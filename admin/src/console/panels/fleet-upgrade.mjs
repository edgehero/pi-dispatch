/**
 * Upgrade the fleet (issue #1361, the WorkUpgradeCalm card since #1715), an operator's page: a release applied in order across the machines, each step as it
 * happens, what is left when it is over, and how a machine goes back.
 *
 * THE RECORD IS THE PAGE. What is drawn is what the driver wrote down (`../../fleet-upgrade.mjs`), so every console says the same, and one
 * that restarts in the middle of its own upgrade draws the next step when it is back. A record a newer console wrote, one that was not
 * read and none at all are three things. An upgrade that no console goes on with says so with Go on.
 *
 * WHAT STAYS A PERSON'S is on the page always, not only where it stops for it.
 */
import { UPGRADE_VERSION_RE } from "@edgehero/pi-dispatch/setup-contract";
import { FLEET_UPGRADE_LIMITS, machinesFor, tookMs } from "../../fleet-upgrade.mjs";
import { docsHref, listed } from "../../words.mjs";
import { onWords, overWords, stoppedWords, waitingWords } from "../fleet-upgrade-actions.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { BEAT_FRESH_MS, HOSTS_UNREAD_TEXT, beatAgeOf, beatFresh, canAct, clockHtml, deploymentUnread, hostAskBlocked, hostPartCase, hostsAsLastRead, hostsUnread, plural, registryReadInPart, timeHtml } from "./common.mjs";
import { act, acts, hostHref, linkHost, list, note, operatorOf, runLink, tableOf } from "./fleet-parts.mjs";
import { said, says } from "./machine-parts.mjs";

/**
 * A button that starts or changes something: none where the deployment was not read, though the upgrade's own read answered, since what
 * runs and waits is not known then. Stop it is drawn all the same: it starts nothing, and is what a person reaches for.
 */
const change = (view, ...rest) => (deploymentUnread(view) ? null : act(view, ...rest));
const unjudged = (view) => (canAct(view) && deploymentUnread(view) ? note("The deployment could not be read, so nothing is started or put back from here. Reload to try again.") : null);

/** What this console read of the upgrade (`fleet-changes-read.mjs`), or unread. */
export const upgradeOf = (view) => view.data?.fleetUpgrade ?? { unread: true };
export const upgradeIsOpen = (got) => ["running", "stopped"].includes(got?.record?.state);
const machinesIn = (view) => list(view.data?.snapshot?.hostBudgets).filter((h) => typeof h?.name === "string");
const changingOf = (view) => view.data?.changes ?? { unread: true };

const SILENT_MS = Object.freeze({ worker: FLEET_UPGRADE_LIMITS.workerMs, "late-restart": FLEET_UPGRADE_LIMITS.consoleMs, doctor: FLEET_UPGRADE_LIMITS.doctorMs });
/**
 * A machine that is at a step and does not report: since when, by its heartbeat or by when the driver first saw it gone, and when this
 * stops by itself, `long` once that is more than a restart takes. Null for one that reports, and where the registry was not read. Never why: a restart is silent for a moment too.
 */
function silentHtml(view, r, m) {
  const s = view.data?.snapshot;
  if (r.state !== "running" || !m || !s || hostsUnread(s) || hostsAsLastRead(s) || hostPartCase(s, m.name) !== null) return null;
  const row = machinesIn(view).find((h) => h.name === m.name) ?? null;
  if (row !== null && (beatFresh(row) || beatAgeOf(row) === null)) return null;
  const since = row === null ? m.silent : view.now - beatAgeOf(row);
  const ends = Number.isFinite(m.asked) && Object.hasOwn(SILENT_MS, m.step) ? m.asked + SILENT_MS[m.step] : null;
  const words = html` ${m.name} does not report ${Number.isFinite(since) ? html`since ${clockHtml(since, view.now)}` : "now"}.${ends === null ? null : html` If that stays so, this stops by itself at ${clockHtml(ends, view.now)}.`}`;
  return { words, long: Number.isFinite(since) && view.now - since > BEAT_FRESH_MS };
}

/** What an upgrade says for itself in one line, for Fleet and the page alike: `{ mark, title, text }`, or null where none is open. */
export function upgradeLine(view, got = upgradeOf(view)) {
  if (!upgradeIsOpen(got)) return null;
  const r = got.record;
  const done = r.machines.filter((m) => m.state === "done").length;
  const at = `${done} of ${plural(r.machines.length, "machine")} done`;
  if (r.state === "stopped") return { fix: true, title: `The upgrade to ${r.to} stands still`, text: `${operatorOf(view) ? `${stoppedWords(r)} ` : ""}${r.resumedAt === null ? "The queues stay paused." : "The queues run."}`, at };
  const waits = waitingWords(got);
  if (got.stranded) return { fix: true, title: `The upgrade to ${r.to} does not go on`, text: operatorOf(view) ? waits : "No console goes on with it. The queues it paused stay paused.", at };
  const now = r.machines.find((m) => m.state === "going");
  const text = waits ?? (r.phase === "pause" ? "It pauses every queue." : r.phase === "wait" ? "It waits for the jobs that run." : r.phase === "resume" ? "It resumes the queues." : now && stepNow(now) !== null ? `${now.back ? "Now" : `${now.name} now`}: ${stepNow(now)}.` : now ? "It goes to the next step." : r.machines.every((m) => m.state === "done") ? "Every machine is done." : "It goes to the next machine.");
  const silent = waits === null && r.phase === "machines" ? silentHtml(view, r, now) : null;
  if (silent !== null) return { fix: silent.long, title: now.back ? `${now.name} goes back to ${now.from}` : `The fleet goes to ${r.to}`, text: html`${text}${silent.words}`, at };
  return { fix: false, title: now?.back ? `${now.name} goes back to ${now.from}` : `The fleet goes to ${r.to}`, text, at };
}
const STEP_NOW = Object.freeze({ image: "its job image", worker: "its packages, then its receiver and worker start again", "late-image": "its job image", "late-restart": "its worker starts again", units: "its Podman units", console: "its console starts again", doctor: "doctor looks at it" });
/** What a machine is at, or null at a step that has nothing of it: units where it runs no Podman, a console where this one does not run there. */
const stepNow = (m) => ((m.step === "units" && !m.podman) || (m.step === "console" && (!m.own || m.back)) ? null : STEP_NOW[m.step]);

// ---- the order ------------------------------------------------------------------------------------------------------------------

const ORDER = Object.freeze([["pause", "Pause everything", "webhooks still come in and wait"], ["wait", "Wait for the jobs that run", "none is ended"], ["machines", "One machine at a time", "its job image, its receiver and worker, the console where it runs, then doctor"], ["resume", "Resume", "every queue but those paused before"]]);
const COLUMNS = Object.freeze([["image"], ["worker", "late-image", "late-restart"], ["console"], ["doctor"]]);
const STEPS = Object.freeze(["image", "worker", "late-image", "late-restart", "units", "console", "doctor"]);
/** One machine's cell for a part of its upgrade: what it is at. */
function cellOf(record, m, i) {
  const steps = COLUMNS[i];
  if (i === 0 && m.notes.some((n) => n.startsWith("image-"))) return "left as it is";
  if (i === 2 && m.notes.includes("console-by-hand")) return "yours to restart";
  if (i === 2 && !m.own && !m.console) return "not here";
  if (m.state === "done") return i === 3 && m.notes.includes("doctor-silent") ? "no answer" : "done";
  if (!["running", "stopped"].includes(record.state) && (m.state === "waiting" || steps.includes(m.step))) return "not done";
  // One of another machine than the console that drives: that console restarts only itself.
  if (i === 2 && !m.own) return "yours to restart";
  if (m.state === "waiting") return "waits";
  if (steps.includes(m.step)) return html`<b>${record.state === "stopped" ? "stopped" : "now"}</b>`;
  if (i === 1 && m.step === "units" && m.podman) return "done, its units are yours";
  return STEPS.indexOf(m.step) > STEPS.indexOf(steps.at(-1)) ? "done" : ["running", "stopped"].includes(record.state) ? "waits" : "not done";
}
/** Why a machine cannot be put back from here now, or null where its preview may say. */
export function backBlocked(record, m, view) {
  if (m.back) return m.state === "done" ? `put back to ${m.from}` : `going back to ${m.from}`;
  if (m.state === "waiting" || (m.state === "going" && m.step === "image")) return `still on ${m.from}`;
  if (record.state === "running") return "stop the upgrade first";
  if (!hostsUnread(view.data?.snapshot) && !registryReadInPart(view.data.snapshot) && !machinesIn(view).some((h) => h.name === m.name)) return "it does not report now, so nothing can be asked of it";
  return null;
}

export function upgradeOrder(view) {
  const got = upgradeOf(view);
  const r = got.record ?? null;
  const title = "Each step";
  if (got.unread) return wfCard({ title, body: says("attention", ui.mark("fix"), html`<b>It was not read.</b> Whether an upgrade is open is not known, so none is offered. This page looks again by itself.`) });
  if (got.unreadable) return wfCard({ title, body: says("attention", ui.mark("fix"), html`<b>A newer console keeps this upgrade.</b> This one cannot read it. Use that console.`) });
  const at = r === null || !upgradeIsOpen(got) ? -1 : ORDER.findIndex(([phase]) => phase === r.phase);
  const over = r !== null && !upgradeIsOpen(got);
  const phases = html`<ul class="wf-next">${ORDER.map(([, words, more], i) => said(r === null || r.state === "ended" ? null : over || i < at ? ui.mark("ready") : i === at ? (r.state === "stopped" ? ui.mark("fix") : ui.icon("clock", { size: "sm" })) : null, words, [more]))}</ul>`;
  if (r === null) return wfCard({ title, sub: "none is open", body: html`${phases}${note("It stops by itself when a step fails or doctor finds something new. The queues then stay paused until you go on or end it.")}` });
  const lead = upgradeLine(view, got);
  // One that was put back does not run the release this went to, however well the rest went.
  const wentBack = r.machines.filter((m) => m.back && m.state === "done");
  const backWords = wentBack.length === 0 ? null : `Put back: ${wentBack.map((m) => `${m.name} to ${m.from}`).join(", ")}.${wentBack.length === r.machines.length ? ` No machine runs ${r.to} by it.` : ""}`;
  const words = lead !== null ? says(lead.fix ? "attention" : null, lead.fix ? ui.mark("fix") : ui.icon("clock", { size: "sm" }), html`<b>${lead.title}.</b> ${lead.text}`)
    : r.state === "done" && wentBack.length === 0 ? says(null, ui.mark("ready"), html`<b>The upgrade to ${r.to} is done,</b> ${timeHtml(r.endedAt ?? r.resumedAt ?? r.at, view.now)}.`)
      : r.state === "done" ? says(null, ui.mark(), html`<b>The upgrade to ${r.to} is over,</b> ${timeHtml(r.endedAt ?? r.resumedAt ?? r.at, view.now)}. ${backWords}`)
        : says(null, ui.mark(), html`<b>The upgrade to ${r.to} was ended early,</b> ${timeHtml(r.endedAt ?? r.at, view.now)}. ${backWords}${wentBack.length > 0 ? " " : null}A machine that was not done may still run an older release.`);
  const rows = r.machines.map((m) => [linkHost(m.name), m.back ? `back to ${m.from}` : `${m.from} to ${r.to}`, ...COLUMNS.map((_c, i) => cellOf(r, m, i))]);
  const buttons = [
    r.state === "stopped" || (r.state === "running" && got.stranded) ? change(view, "fleet-upgrade-go-on", "Go on", [], { kind: "primary", icon: "play" }) : null,
    r.state === "running" ? act(view, "fleet-upgrade-stop", "Stop it", [], { icon: "pause" }) : null,
    r.state === "stopped" ? change(view, "fleet-upgrade-end", "End it and resume", [], { kind: "paid", icon: "cancel" }) : null,
  ];
  // Which console drives, and so restarts itself: said on every console, and that this page comes back only on that one.
  const driver = r.state === "running" && !got.stranded ? r.machines.find((m) => m.own && !m.back && m.state !== "done") : undefined;
  const restart = driver === undefined ? null : note(driver.name === got.self ? `This console runs on ${driver.name} and starts again there. This page comes back by itself.` : `The console on ${driver.name} does this, and starts again there.`);
  return wfCard({
    title, sub: at === -1 ? (over ? "over" : null) : `step ${at + 1} of ${ORDER.length}, ${lead.at}`,
    body: html`${words}${acts(buttons)}${upgradeIsOpen(got) ? unjudged(view) : null}${r.state === "stopped" ? note(html`Go on: ${onWords(r).join(" ")}`) : null}${phases}${tableOf("Each machine", ["Machine", "Release", "Job image", "Services", "Console", "Doctor"], rows)}${restart}`,
  });
}

// ---- the release and its button ------------------------------------------------------------------------------------------------

const LEFT_WORDS = Object.freeze({ there: "runs it already", newer: "runs a newer one", "no-version": "does not say which it runs" });
export function upgradeWhat(view) {
  const got = upgradeOf(view);
  const r = got.record ?? null;
  const notes = ui.outLink({ href: docsHref("docs/upgrading.md"), label: "What each release changes" });
  if (got.unread || got.unreadable) return wfCard({ title: "The release", body: note("Nothing can be started from here until the upgrade can be read.") });
  if (upgradeIsOpen(got)) return wfCard({ title: `pi-dispatch ${r.to}`, body: html`${props([["Begun", html`<span>${timeHtml(r.at, view.now)}, by ${r.by}</span>`], ["Paused before it", r.pausedBefore.length === 0 ? "nothing" : r.pausedBefore.join(", ")]])}${acts([notes])}` });
  const s = view.data?.snapshot;
  const to = got.version;
  const title = "Start an upgrade";
  if (typeof to !== "string" || !UPGRADE_VERSION_RE.test(to)) return wfCard({ title, body: note("Which release this console runs is not known, so none is offered.") });
  if (!s || hostsUnread(s) || registryReadInPart(s)) return wfCard({ title, body: says("attention", ui.mark("fix"), html`<b>Not every machine was read.</b> ${s && !hostsUnread(s) ? "An upgrade starts from the whole fleet, so none is offered now." : HOSTS_UNREAD_TEXT}`) });
  const rows = machinesIn(view);
  if (rows.length === 0) return wfCard({ title, body: note("No machine reports, so there is nothing to upgrade.") });
  const { leave } = machinesFor(rows, to, { self: got.self });
  const left = new Map(leave.map((l) => [l.name, l.why]));
  const blocked = view.readOnly ? "This console is read-only, so it changes nothing here." : heldBy(changingOf(view));
  const box = (h) => {
    const cannot = hostAskBlocked(view, h.name);
    const own = h.name === got.self;
    const words = [own && got.managed !== true ? "no service manager runs this console, so upgrade it by itself" : own ? "last: this console runs there" : null, cannot === null ? null : "its worker takes no requests: upgrade it there", left.has(h.name) ? LEFT_WORDS[left.get(h.name)] : null].filter((w) => w !== null);
    const on = !left.has(h.name) && cannot === null && !(own && got.managed !== true);
    return html`<li><label><input type="checkbox" name="hosts" data-in-list="hosts" value="${h.name}"${on ? html` checked` : null}> <span>${h.name}<small>${h.version ?? "release not published"}${words.length > 0 ? `; ${words.join("; ")}` : ""}</small></span></label></li>`;
  };
  const form = blocked !== null ? null : act(view, "fleet-upgrade-start", "Preview the upgrade", [], {
    kind: "primary", icon: "eye",
    fields: html`${ui.field({ label: "Release", id: "wup-version", hint: `One exact version. This console runs ${to}.`, control: ui.input({ id: "wup-version", name: "version", value: to, maxlength: 64, needed: true, autocomplete: "off", spellcheck: false }) })}<h3 class="wf-h3">Machines</h3><ul class="wf-checks">${rows.map(box)}</ul>`,
  });
  const asRead = hostsAsLastRead(view.data?.snapshot);
  const none = leave.length === rows.length ? says(null, ui.mark(asRead || leave.some((l) => l.why === "no-version") ? undefined : "ready"), html`<b>No machine ${asRead ? "ran" : "runs"} an older release than ${to}${asRead ? ", as their rows were last read" : ""}.</b>`) : null;
  return wfCard({ title, body: html`${none}${blocked === null ? null : note(blocked)}${form}${note("Back up first. A machine can go back only until something was written that its old release cannot read.")}${acts([notes])}` });
}

// ---- after it, and what stays yours --------------------------------------------------------------------------------------------

/** What no upgrade from here does: a person's on every fleet, said before one starts. */
export const STAYS_YOURS = Object.freeze([
  ["A machine on Podman", "it stops there for pi-dispatch service install --force"],
  ["A console on another machine", "restart it there yourself: a console restarts only itself"],
  ["A receiver that is not this deployment's service", "upgrade it where it runs"],
  ["Windows", "its worker cannot upgrade itself: use the commands there"],
  ["A network proxy that needs more than this release's rules", "doctor stops the upgrade there, and pi-dispatch up settles it"],
]);
/** What an upgrade that is over leaves to a person, a sentence each. */
function todoOf(r) {
  const byHand = r.machines.flatMap((m) => [...(m.notes.includes("console-by-hand") ? [`Restart the console on ${m.name}.`] : []), ...(m.notes.includes("receiver-by-hand") ? [`Upgrade the receiver on ${m.name}: it is not this deployment's service.`] : []), ...(m.notes.includes("doctor-silent") ? [`Doctor gave no result on ${m.name}: run it from its page.`] : [])]);
  return [...overWords(r), ...byHand];
}
export function upgradeAfter(view) {
  const got = upgradeOf(view);
  const r = got.record ?? null;
  const title = "What stays yours";
  const yours = html`<h3 class="wf-h3">On every fleet</h3><ul class="wf-next">${STAYS_YOURS.map(([what, how]) => said(null, what, [how]))}</ul>`;
  if (r === null || upgradeIsOpen(got)) return wfCard({ title, body: html`${note("Jobs that were in line may be refused for want of a field the new release expects. They are listed here once it is over, to run again.")}${yours}` });
  const left = got.left ?? { unread: true };
  const runs = list(left.runs);
  const again = left.unread ? note("Which jobs were refused could not be read. This page looks again by itself.")
    : html`${runs.length === 0 ? says(null, ui.mark(left.short ? undefined : "ready"), html`<b>${left.short ? "No refused job was found, and not every run could be read." : "No job was refused for want of a field."}</b>`)
      : html`${says("attention", ui.mark("fix"), html`<b>${plural(runs.length, "job")} ${runs.length === 1 ? "was" : "were"} refused for want of a field.</b> ${runs.length === 1 ? "It" : "Each"} can run again, and spends then.`)}${note(html`${runs.slice(0, 5).map((id, i) => html`${i > 0 ? ", " : null}${runLink(id)}`)}${runs.length > 5 ? ` and ${runs.length - 5} more` : null}${left.short ? ". Not every run could be read, so there may be more." : null}`)}${acts([change(view, "fleet-upgrade-rerun", `Run ${runs.length === 1 ? "it" : "them"} again`, [], { kind: "paid", icon: "rerun" })])}`}${left.claimed > 0 ? note(`${plural(left.claimed, "job")} refused then ${left.claimed === 1 ? "was" : "were"} asked to run again already.`) : null}`;
  const todo = todoOf(r);
  return wfCard({ title, body: html`${again}${list(left.runs).length > 0 ? unjudged(view) : null}${todo.length > 0 ? html`<ul class="wf-next">${todo.map((t) => said(ui.mark("fix"), "Yours to do", [t]))}</ul>` : null}${yours}` });
}

// ---- roll back -----------------------------------------------------------------------------------------------------------------

export function upgradeBack(view) {
  const got = upgradeOf(view);
  const r = got.record ?? null;
  const title = "Roll back";
  if (r === null || got.unread) return wfCard({ title, body: note(got.unread ? "What can go back is not known until the upgrade can be read." : "Once a machine was upgraded, it can be put back from here, one at a time.") });
  const rows = r.machines.map((m) => {
    const why = backBlocked(r, m, view);
    return [linkHost(m.name), why === null ? `to ${m.from}` : why, why === null ? change(view, "fleet-upgrade-back", "Put it back", [["host", m.name]], { kind: "ghost", icon: "rerun" }) ?? "" : ""];
  });
  return wfCard({
    title, body: html`${tableOf("Which machine can go back", ["Machine", "Back", { name: "Put it back" }], rows)}${unjudged(view)}${note("Each gets the job image and exactly the packages it had.")}${note("The preview asks the machine first. It is refused where a file was written that the old release cannot read, and names it.")}`,
  });
}

// ---- one panel by two addresses --------------------------------------------------------------------------------------------------

/** `p-wupc-start` while none is open and `p-wupc-what` while one is; `p-wupc-after` until it is over and `p-wupc-left` from then on. */
const isOpen = (view) => { const got = upgradeOf(view); return !got.unread && !got.unreadable && upgradeIsOpen(got); };
const isOver = (view) => { const got = upgradeOf(view); return !got.unread && !got.unreadable && (got.record ?? null) !== null && !upgradeIsOpen(got); };
export const upgradeStart = (view) => (isOpen(view) ? html`` : upgradeWhat(view));
export const upgradeBegan = (view) => (isOpen(view) ? upgradeWhat(view) : html``);
export const upgradeUntil = (view) => (isOver(view) ? html`` : upgradeAfter(view));
export const upgradeLeft = (view) => (isOver(view) ? upgradeAfter(view) : html``);

// ---- the page's own panels (issue #1715, the WorkUpgradeCalm card) ---------------------------------------------------------------

/** Why no upgrade starts while a machine is being renamed or retired, or null. */
function heldBy(changing) {
  const busy = list(changing.changing);
  return changing.unread ? "Whether a machine is being renamed or retired could not be read. None starts while one is."
    : busy.length > 0 ? `${listed(busy.map((c) => c.host))} ${busy.length === 1 ? "is" : "are"} being renamed or retired. Let that end first.` : null;
}
const opens = (id, label, kind = "btn btn--sm btn--ghost") => html`<a class="${kind}" href="#${id}">${label}</a>`;
const say = (words, more) => html`<div data-ask><p class="pg-say">${words}</p>${more === null ? null : html`<p class="kn-w">${more}</p>`}</div>`;
const openRecord = (got) => (got.unread || got.unreadable || !upgradeIsOpen(got) ? null : got.record);

/** The page's title: the release it goes to, or went to. */
export function upgradeTitle(view) {
  const got = upgradeOf(view);
  const to = got.record?.to ?? null;
  return to !== null ? `Upgrade to ${to}` : "Upgrade the fleet";
}
export const upgradeHeadEnd = () => html`<div class="wf-head__end">${ui.outLink({ href: docsHref("docs/upgrading.md"), label: "What each release changes" })}</div>`;

/** `p-wupc-stop`: how it stands in one sentence, and the one thing to press. */
export function upgradeStands(view) {
  const got = upgradeOf(view), r = got.record ?? null;
  if (got.unread) return wfCard({ title: "It was not read", body: say("Whether an upgrade is open is not known, so none is offered.", "This page looks again by itself.") });
  if (got.unreadable) return wfCard({ title: "A newer console keeps this upgrade", body: say("This one cannot read it.", "Use that console.") });
  const detail = opens("p-wupc-full", "Each step");
  const open = openRecord(got);
  if (open === null) {
    const s = view.data?.snapshot, to = got.version, rows = machinesIn(view);
    const known = s && !hostsUnread(s) && !registryReadInPart(s) && typeof to === "string" && UPGRADE_VERSION_RE.test(to);
    const behind = known && rows.length > 0 ? machinesFor(rows, to, { self: got.self }) : null;
    const older = behind === null ? null : rows.length - behind.leave.length;
    // What the form ticks: a machine whose worker takes no request, or this console's own where nothing runs it, goes by itself.
    const can = behind === null ? 0 : behind.take.filter((t) => hostAskBlocked(view, t.name) === null && !(t.own && got.managed !== true)).length;
    const start = known && rows.length === 0 ? null : opens("p-wupc-start", older === 0 ? "Another release" : view.readOnly ? "The machines" : "Choose the machines", older === 0 || view.readOnly ? "btn btn--sm" : "btn btn--sm btn--primary");
    const next = known && rows.length === 0 ? "No machine reports, so there is nothing to upgrade." : older === null ? "Which machines run an older release is not known." : older === 0 ? (behind.leave.some((l) => l.why === "no-version") ? `No machine says that it runs an older release than ${to}.` : hostsAsLastRead(s) ? `Every machine ran ${to} or newer when their rows were last read.` : `Every machine runs ${to} or newer.`) : can === older && !view.readOnly ? `${plural(older, "machine")} can go to ${to}.` : `${plural(older, "machine")} ${older === 1 ? "runs" : "run"} an older release than ${to}, and ${can === 0 || view.readOnly ? "none can" : `${can} can`} go from here${view.readOnly ? ": this console is read-only" : ""}.`;
    if (r === null) return wfCard({ title: "No upgrade is open", body: html`${say(next, older === 0 ? null : heldBy(changingOf(view)))}${acts([start])}` });
    const back = r.machines.filter((m) => m.back && m.state === "done");
    const when = timeHtml(r.endedAt ?? r.resumedAt ?? r.at, view.now);
    const title = r.state === "done" && back.length === 0 ? `The upgrade to ${r.to} is done` : r.state === "done" ? "It is over" : "It was ended early";
    const words = back.length > 0 ? `Put back: ${back.map((m) => `${m.name} to ${m.from}`).join(", ")}.` : r.state === "done" ? null : "A machine that was not done may still run an older release.";
    return wfCard({ title, sub: when, body: html`${words === null ? say(next, null) : say(words, next)}${acts([start, detail])}` });
  }
  const lead = upgradeLine(view, got);
  const m = r.machines.find((x) => x.state !== "done") ?? null;
  const goOn = change(view, "fleet-upgrade-go-on", "Go on", [], { kind: r.state === "stopped" && m !== null ? null : "primary", icon: "play" });
  if (r.state === "stopped") {
    const doctor = r.reason === "doctor-failed" && list(m?.found).length > 0;
    return wfCard({
      title: m === null ? "It stands still" : `It stands still at ${m.name}`,
      body: html`${say(!operatorOf(view) ? "It waits for an operator." : doctor ? `${m.found.join(". ")}.`.replace(/\.\.$/, ".") : stoppedWords(r), html`${doctor ? "Doctor found it, and it was fine before. " : null}${r.resumedAt === null ? "The queues stay paused until you choose." : "The queues run."}`)}${acts([m === null ? null : html`<a class="btn btn--sm btn--answer" href="${hostHref(m.name)}">${ui.icon("chev-r", { size: "sm" })}Open ${m.name}</a>`, goOn, change(view, "fleet-upgrade-end", "End it and resume", [], { kind: "ghost" }), detail])}${unjudged(view)}`,
    });
  }
  return wfCard({
    title: lead.title, sub: lead.at,
    body: html`${say(lead.text, got.stranded ? null : r.resumedAt === null ? "The queues are paused until it is over. Webhooks still come in and wait." : null)}${acts([got.stranded ? goOn : null, act(view, "fleet-upgrade-stop", "Stop it", [], { icon: "pause" }), detail])}${got.stranded ? unjudged(view) : null}`,
  });
}

/** How far a machine is, in whole percents: its steps behind it, of all of them. */
const partOf = (m) => (m.state === "done" ? 100 : m.state === "waiting" ? 0 : Math.round(((STEPS.indexOf(m.step) + 1) / (STEPS.length + 1)) * 100));
const tookWords = (r, m) => { const ms = tookMs(r, m); return ms === null ? "" : `, ${plural(Math.max(1, Math.round(ms / 60_000)), "minute")}`; };
function machineWords(r, m) {
  if (m.state === "done") return m.back ? `put back to ${m.from}${tookWords(r, m)}` : `done${tookWords(r, m)}`;
  if (m.state === "waiting") return !upgradeIsOpen({ record: r }) ? "not done" : m.own ? "last: this console runs there" : "waits";
  if (r.state === "stopped") return m.step === "doctor" ? "its services run, doctor fails".replace("fails", r.reason === "doctor-failed" ? "fails" : "did not say") : `stopped at ${STEP_NOW[m.step].replace(/ (?:starts? again|looks at it)$/, "").replace(", then its receiver and worker", "")}`;
  return r.state === "running" ? stepNow(m) ?? "goes to the next step" : "not done";
}
/** `p-wupc-order`: each machine with its two releases and how far it is; where none is open, what an upgrade does. */
export function upgradeBars(view) {
  const got = upgradeOf(view), r = got.record ?? null;
  const title = "One after the other";
  if (r === null || got.unread || got.unreadable) return wfCard({ title, body: html`<ul class="wf-next">${ORDER.map(([, words, more]) => said(null, words, [more]))}</ul>${note("It stops by itself when a step fails or doctor finds something new. The queues then stay paused until you choose.")}` });
  const rows = r.machines.map((m) => {
    const state = m.state === "done" ? "done" : m.state === "waiting" ? "to" : r.state === "stopped" ? "bad" : r.state === "running" ? "now" : "to";
    return html`<li class="up--${state}"><b><a href="${hostHref(m.name)}">${m.name}</a></b><span class="up-v">${m.back ? `back to ${m.from}` : `${m.from} to ${r.to}`}</span><svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/><rect class="up-f" width="${partOf(m)}%" height="10" rx="5"/></svg><small>${machineWords(r, m)}</small></li>`;
  });
  return wfCard({ title, sub: html`begun ${timeHtml(r.at, view.now)}, by ${r.by}`, end: openRecord(got) === null ? null : opens("p-wupc-what", "What it began with", "link"), body: html`<ul class="up">${rows}</ul>` });
}

/** `p-wupc-back`: the machines that may go back now. Every one, with why it may not, is behind Every machine. */
export function upgradeBacks(view) {
  const got = upgradeOf(view), r = got.record ?? null;
  if (r === null || got.unread || got.unreadable) return wfCard({ title: "Back to how it was", body: note(got.unread || got.unreadable ? "What can go back is not known until the upgrade can be read." : "Once a machine was upgraded, it can be put back from here, one at a time.") });
  const can = r.machines.filter((m) => backBlocked(r, m, view) === null);
  const end = opens("p-wupc-backs", "Every machine", "link");
  const title = "Back to how it was";
  if (can.length === 0) return wfCard({ title, end, body: note(r.state === "running" ? "Stop the upgrade first, then a machine can go back." : "No machine can go back now.") });
  return wfCard({ title, end, body: ui.lineList(can.map((m) => ({ mark: "rerun", title: m.name, small: `to ${m.from}`, href: hostHref(m.name), button: change(view, "fleet-upgrade-back", "Put it back", [["host", m.name]]) })), { say: true }) });
}

/** `p-wupc-yours`: what is left to a person: during it what to expect, after it what is there. */
export function upgradeYours(view) {
  const got = upgradeOf(view), r = got.record ?? null;
  const title = "Yours to do";
  const end = opens(r !== null && openRecord(got) === null && !got.unread && !got.unreadable ? "p-wupc-left" : "p-wupc-after", "What stays yours", "link");
  const during = [{ mark: "box", title: "Jobs in line may be refused", small: "they stand here once it is over, to run again", href: "#p-wupc-after" }, { mark: "terminal", title: "A console on another machine", small: "restart it there", href: "#p-wupc-after" }];
  if (r === null || got.unread || got.unreadable || upgradeIsOpen(got)) return wfCard({ title, end, body: ui.lineList(during, { say: true }) });
  const left = got.left ?? { unread: true };
  const runs = list(left.runs), todo = todoOf(r);
  const at = "#p-wupc-left";
  const rows = [
    left.unread ? { mark: ui.mark(), title: "Which jobs were refused is not known", small: "this page looks again by itself", href: at }
      : runs.length > 0 ? { mark: ui.mark("fix"), title: `${plural(runs.length, "job")} ${runs.length === 1 ? "was" : "were"} refused for want of a field`, small: `${runs.length === 1 ? "it" : "each"} can run again, and spends then`, href: at, button: change(view, "fleet-upgrade-rerun", "Run again", [], { kind: "paid", icon: "rerun" }) }
        : { mark: ui.mark(left.short ? undefined : "ready"), title: left.short ? "No refused job was found" : "No job was refused", small: left.short ? "not every run could be read" : null, href: at },
    ...todo.slice(0, 3).map((t) => ({ mark: ui.mark("fix"), title: t, href: at })),
  ];
  return wfCard({ title, end, body: html`${ui.lineList(rows, { say: true })}${todo.length > 3 ? note(html`<a class="link" href="${at}">${todo.length - 3} more</a>`) : null}` });
}
