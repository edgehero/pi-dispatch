/**
 * Issue #1580 (the WorkFault card): one request for one fault (`/parked/fault?id=`): what several stopped runs share, what the machine or the
 * provider said, what changed just before, what pi-dispatch did by itself, which tasks wait, and three things a person may do. No task
 * owns it, so it has an address of its own under Needs you, whose list and Home hold the one item (`faultNeedItem`).
 *
 * Drawn from the snapshot's `faults` (`faults-view.mjs`) and its waiting rows; what changed is an operator's own read of the audit log. A
 * viewer reads that tasks wait, for what kind of fault, since when and what was tried: never what was said, found or changed, or by whom.
 */
import { FAULT_WINDOW_MS } from "@edgehero/pi-dispatch/fault-judge";
import { findingOf } from "@edgehero/pi-dispatch/fault-reasons";
import { FAULT_OVER_SHOWN_MS, faultCauseNoun, faultId, faultJobs, faultNoun, faultOfId, faultPlace, faultSettingsOf, faultWaits, faultsUnread, openFaultsOf } from "../../faults-view.mjs";
import { plural } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { NEED_READ_ONLY_TEXT, NEED_WHY, foldHtml, itemMark } from "../needs-you.mjs";
import { props, tile, wfCard } from "./automation-page.mjs";
import { ageText, canAct, clockHtml, exactTimeHtml, hostAskBlocked, hostOperation, hostSettingForm, settingHosts, usdText } from "./common.mjs";
import { act, itemOf, linkHost, note, operatorOf, ref, runLink, said, tableOf, taskOf } from "./fleet-parts.mjs";

const NONE = "No fault holds any job now.";
const GONE = "This fault is not kept any more: one that is over is kept for a week.";
const UNREAD = "The faults could not be read. The next refresh tries again.";
const cap = (words) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
const list = (value) => (Array.isArray(value) ? value : []);

/** The fault this page is of: the one its address names, or the one that is open longest; null for none. */
export const faultShown = (view) => (faultId(view.query?.id) === null ? openFaultsOf(view.data?.snapshot)[0] ?? null : faultOfId(view.data?.snapshot, view.query.id));
const rowsOf = (view) => { const w = view.data?.snapshot?.waiting ?? view.data?.waiting; return Array.isArray(w?.rows) ? w.rows : null; };
const waitsOf = (view, fault) => faultWaits(fault, rowsOf(view));
const tasks = (count) => plural(count, "task waits", "tasks wait");
/** Every job that would hit it, for who reads it: "Every job on mini1". */
const jobsWords = (view, fault) => (operatorOf(view) ? faultJobs(fault) : fault.cause === "provider" ? "with a model provider" : fault.cause === "forge" ? "for a forge" : fault.cause === "setup" ? "of an automation" : "on a machine");
/** The page's title: "Jobs stop on mini1". */
export function faultTitle(view) {
  const fault = faultShown(view);
  return fault === null ? "One fault, one request" : fault.closedAt === null ? `Jobs stop ${jobsWords(view, fault)}` : `${cap(faultPlace(fault, { viewer: !operatorOf(view) }))}: the fault is over`;
}
/** Under the title, for its page's head. */
export function faultLead(view) {
  const fault = faultShown(view);
  if (fault === null) return view.data?.readFailed === true || faultsUnread(view.data?.snapshot) ? UNREAD : view.query?.id ? GONE : NONE;
  const { count } = waitsOf(view, fault);
  return fault.closedAt !== null ? "Its tasks go on, and nothing is left to do" : `${tasks(count)}, and nothing more is spent`;
}

/** The page's head: its title, the words under it, its crumb, and the way to the machine for a page that names one. */
export function faultHead(view) {
  const fault = faultShown(view), host = fault !== null && operatorOf(view) ? fault.parts.host : null;
  return {
    title: faultTitle(view), description: faultLead(view), crumb: fault === null ? "One fault" : faultPlace(fault, { viewer: !operatorOf(view) }),
    ...(host === null ? {} : { end: html`<div class="wf-head__end">${ui.btn({ href: hrefOf("host", { name: host }), kind: ["sm", "ghost"], icon: "fleet", label: `Open ${host}` })}</div>` }),
  };
}

/** What the doctor found that fits the cause, the newest of what its own look at this fault and that machine's last run say: `{ id, label, at, host }` or null. */
function findingNow(view, fault) {
  const host = fault.parts.host;
  const row = list(view.data?.snapshot?.doctor?.hosts).find((one) => one?.name === host && !one.unreadable) ?? null;
  const own = fault.doctor === null ? null : { at: fault.doctor.at, host: fault.doctor.host, finding: fault.doctor.finding };
  const last = row === null || !Number.isSafeInteger(row.at) || row.at < fault.since ? null : { at: row.at, host, finding: findingOf(row.checks, fault.cause) };
  const newest = [own, last].filter(Boolean).sort((a, b) => b.at - a.at)[0] ?? null;
  return newest?.finding ? { ...newest.finding, at: newest.at, host: newest.host } : null;
}
/** The button that mends what the doctor found, where the console has one, else the way to it. */
function fixOf(view, finding) {
  if (finding.id.startsWith("egress.")) return hostOperation(view, { action: "egress-start", host: finding.host, label: "Start the proxy", icon: "play", argv: null });
  if (finding.id.startsWith("secrets.")) return ui.btn({ href: hrefOf("secrets"), kind: ["sm"], icon: "chev-r", label: "Open Secrets" });
  return ui.btn({ href: hrefOf("host", { name: finding.host }), kind: ["sm"], icon: "chev-r", label: `Open ${finding.host}` });
}
/** The three things a person may do: try one job now, run the doctor, and let its jobs go on. */
function actsOf(view, fault, { solid = false } = {}) {
  if (!canAct(view) || fault.closedAt !== null) return null;
  const host = fault.parts.host;
  return html`${fault.trying === null ? act(view, "fault-try", "Try one job now", [["fault", fault.id]], { kind: solid ? "answer" : null, icon: "rerun" }) : null}${host !== null && hostAskBlocked(view, host) === null ? act(view, "host-doctor", "Run the doctor", [["host", host]], { icon: "doctor" }) : null}${act(view, "fault-go-on", "Let jobs go on", [["fault", fault.id]], { kind: "ghost" })}`;
}
const nextWords = (view, fault, count) => {
  if (fault.trying !== null) return "One job is trying it now.";
  const when = Number.isFinite(view.now) && fault.nextTryAt <= view.now ? "within minutes" : html`at ${clockHtml(fault.nextTryAt, view.now)}`;
  // On the first day no job starts while the doctor finds something (fault-hold.mjs).
  const found = fault.doctor?.finding && fault.nextTryAt - fault.openedAt < FAULT_WINDOW_MS;
  return html`${found ? html`The doctor looks again ${when}, and one job tries it once that finds nothing` : html`It tries one job by itself ${when}`}. If that one gets through, ${count === 1 ? "the task goes" : `all ${count} go`} on and this closes.`;
};

/** The one item of a fault on Needs you and on Home (`needsItemsOf`). */
export function faultNeedItem(view, fault) {
  const you = operatorOf(view), { count } = waitsOf(view, fault);
  const href = hrefOf("fault", { id: fault.id });
  const place = faultPlace(fault, { viewer: !you });
  const finding = you ? findingNow(view, fault) : null;
  return {
    kind: "fault", ref: place, refHref: href, rowHref: href, prio: "blocking", at: fault.since, title: `Jobs stop ${jobsWords(view, fault)}: ${tasks(count)} for one fault`,
    say: `${tasks(count)} for one fault`, lead: finding !== null ? `${finding.label}.` : you && fault.said ? fault.said.text : null, quote: finding === null && you && Boolean(fault.said), by: finding === null && you && fault.said ? "What the last run got" : null,
    why: NEED_WHY.fault, todo: finding !== null ? "mend what the doctor found, and its tasks go on" : you ? "mend it, and its tasks go on by themselves" : "a person mends it, and its tasks go on by themselves", holds: plural(count, "task"),
    acts: html`${finding !== null && canAct(view) ? fixOf(view, finding) : actsOf(view, fault)}${ui.btn({ href, kind: ["sm", "ghost"], icon: "chev-r", label: "Open it" })}`,
    act: ui.btn({ href, kind: ["sm"], icon: "chev-r", label: "Open it" }),
  };
}

const fact = (term, value, more) => html`<div><dt>${term}</dt><dd><b>${value}</b>${more === null ? null : html`<small>${more}</small>`}</dd></div>`;
const empty = (view, title) => wfCard({ title, body: note(faultLead(view)) });

/** What the stopped runs share, in one line. */
function sharedWords(view, fault) {
  if (!operatorOf(view)) return faultCauseNoun(fault.cause);
  const where = faultPlace(fault);
  return fault.cause === "provider" || fault.cause === "forge" ? `${faultCauseNoun(fault.cause)}: ${where}` : fault.cause === "setup" ? `The setup of ${where}` : fault.cause === "unknown" ? faultCauseNoun("unknown") : `${faultCauseNoun(fault.cause)} on ${where}`;
}
function changedTable(view, fault) {
  if (!operatorOf(view)) return note("What changed just before it is an operator's to read.");
  const read = view.data?.faultChanges;
  if (!read || read.unread) return note("What changed before it could not be read. The next refresh tries again.");
  const at = (ms) => exactTimeHtml(ms);
  const rows = [
    ...(fault.goodAt === null ? [] : [{ at: fault.goodAt, cells: [at(fault.goodAt), said(`A run completed ${faultJobs(fault)}, the last one`), ""] }]),
    ...read.rows.map((one) => ({ at: one.at, cells: [html`<b>${at(one.at)}</b>`, said(html`<b>${one.what}</b>`), one.who ?? ""] })),
    { at: fault.since, cells: [at(fault.since), said("The first run stopped"), ""] },
  ].sort((a, b) => a.at - b.at);
  return html`${tableOf("What changed just before", ["When", "What", "Who"], rows.map((r) => r.cells))}${read.rows.length === 0 ? note("Nothing changed through pi-dispatch before it. The provider or the machine is the first place to look.") : read.more ? note(html`<a class="link" href="${hrefOf("audit")}">The audit log</a> has the changes before these.`) : null}${note("A change someone made in a file directly is not in this list.")}`;
}

/** p-wfl-ask: the request. */
export function faultAsk(view) {
  const fault = faultShown(view);
  if (fault === null) return empty(view, "One fault, one request");
  const you = operatorOf(view), { stopped, held, count } = waitsOf(view, fault);
  const over = fault.closedAt !== null;
  const finding = you && !over ? findingNow(view, fault) : null;
  const tried = fault.tries.filter((one) => one.run !== null && one.said !== "waited").length;
  const quote = !you || fault.said === null ? null : html`<blockquote class="ny__q"><p>\u201c${fault.said.text}\u201d</p><footer>What the last run got, ${clockHtml(fault.said.at, view.now)}</footer></blockquote>`;
  return wfCard({
    title: "One fault, one request", sub: over ? "it is over" : "on Needs you",
    body: html`<div class="ny__top">${over ? null : itemMark({ kind: "fault" }, { viewer: !you })}<span class="ny__ref">${faultPlace(fault, { viewer: !you })}</span><span class="ny__kind">Do</span>${over ? null : html`<span class="ny__prio" title="Priority: blocking">${ui.icon("flag", { size: "sm" })}Blocking</span>`}<span class="ny__when">since ${clockHtml(fault.since, view.now)}</span></div>
<h3 class="wq-q">Every job ${jobsWords(view, fault)} ${over ? "stopped" : "stops"} for the same fault</h3>
${finding === null ? null : ui.banner({ status: "attention", sm: true, title: `The doctor found it: ${finding.label}`, body: html`${linkHost(finding.host)}, ${exactTimeHtml(finding.at)}`, actions: canAct(view) ? fixOf(view, finding) : null })}${quote}
<dl class="wac-facts">${fact("What they share", sharedWords(view, fault), fault.elsewhere > 0 ? `${plural(fault.elsewhere, "run")} without it completed since` : null)}${over ? null : fact("What waits", plural(count, "task"), `${stopped.length} stopped, ${held.length} never started. No round used`)}${fact("What it cost", `${usdText(fault.costMicros)} paid`, `${plural(fault.attempts, "run")}, ${tried === 0 ? "none of them a try" : `${tried} of them ${tried === 1 ? "a try" : "tries"}`}`)}</dl>
${fault.again > 0 ? note(`It came back: this request opened again ${fault.again === 1 ? "once" : `${fault.again} times`} within a day of being over.`) : null}
<h3 class="wf-h3">What changed just before</h3>
${changedTable(view, fault)}
${over ? null : html`<div class="ny__acts">${actsOf(view, fault, { solid: finding === null })}<span class="ny__after">${nextWords(view, fault, count)}</span></div>${view.readOnly && you ? note(NEED_READ_ONLY_TEXT) : null}`}`,
  });
}

const TRY_SAID = Object.freeze({
  fault: ["It tries one job.", "The same fault."], good: ["It tries one job.", "It got through."], unclear: ["It tries one job.", "That one ended for something else, so the fault may still be there."],
  waited: ["It tries one job.", "That one had to wait for something else, so nothing was tried."], doctor: ["The doctor looks first.", "It found something, so no job was paid for."],
});
/** What ended it. A run that got through is the one proof that it works again. */
const CLOSED = Object.freeze({
  run: { title: (place) => `${place} works again`, night: "It works again.", said: "One job got through" }, person: { title: () => "A person let its jobs go on", night: "A person lets its jobs go on.", said: "Nothing has said yet that it works again" },
  gone: { title: () => "Its machine has not looked for a day", night: "Its machine has not looked for a day.", said: "Nothing waits for that machine any more" }, off: { title: () => "Stopping for one fault was switched off", night: "It was switched off.", said: "Each job is tried alone again" },
  idle: { title: () => "Nothing waited for it for a day", night: "Nothing had waited for it for a day.", said: "Its tasks were cancelled, or their automation was changed" },
});
const closedWhy = (fault) => (Object.hasOwn(CLOSED, fault.closedBy?.why ?? "") ? fault.closedBy.why : "run");

/** Home's lines for the faults that a run ended in the last day (the card's "mini1 works again"): the good news, where the bad news stood. */
export function faultOverLines(view) {
  const over = list(view.data?.snapshot?.faults?.rows).filter((fault) => fault?.closedAt !== null && closedWhy(fault) === "run" && Number.isFinite(view.now) && view.now - fault.closedAt < FAULT_OVER_SHOWN_MS);
  return over.length === 0 ? null : over.slice(0, 3).map((fault) => html`<p class="fl__h tone-ok"><span class="dot"></span><span><a class="link" href="${hrefOf("fault", { id: fault.id })}">${CLOSED.run.title(cap(faultPlace(fault, { viewer: !operatorOf(view) })))}</a> since ${clockHtml(fault.closedAt, view.now)}: every task that waited for it goes on.</span></p>`);
}

/** p-wfl-night: what pi-dispatch did by itself. */
export function faultNight(view) {
  const fault = faultShown(view);
  if (fault === null) return empty(view, "What happened");
  const line = (at, what, more, now = false) => html`<li${now ? html` class="wq-rounds__now"` : null}><time>${at === null ? "Now" : clockHtml(at, view.now)}</time><span><b>${what}</b> ${more}</span></li>`;
  const others = fault.firsts.slice(1);
  const tries = fault.tries.slice(-4), before = fault.tries.length - tries.length;
  const trying = fault.trying === null ? null : fault.runs.find((run) => fault.trying.run === run.run || String(fault.trying.run ?? "").startsWith(run.job)) ?? null;
  return wfCard({
    title: "What happened", sub: "what pi-dispatch did by itself",
    body: html`<ol class="wq-rounds">${line(fault.since, "A run stops.", others.length === 0 ? "" : html`Then ${others.map((at, i) => html`${i === 0 ? null : i === others.length - 1 ? " and " : ", "}one at ${clockHtml(at, view.now)}`)}.`)}${line(fault.openedAt, `${fault.firsts.length} in a row: one fault.`, `No more jobs start ${jobsWords(view, fault)}.`)}${before > 0 ? line(fault.tries[0].at, `${plural(before, "try", "tries")} before these.`, "Never more than one job at a time.") : null}${tries.map((one) => line(one.at, ...(TRY_SAID[one.said] ?? TRY_SAID.unclear)))}${fault.closedAt !== null
      ? line(fault.closedAt, CLOSED[closedWhy(fault)].night, "Its tasks go on, the oldest first.", true)
      : fault.trying !== null ? line(null, "One job is trying it.", html`${trying === null || itemOfTask(trying.task) === null ? null : html`${taskOf(view, { item: trying.task })}, `}${Number.isFinite(view.now) ? `for ${ageText(Math.max(0, view.now - fault.trying.at))}` : ""}. The others wait for how it ends.`, true)
        : line(fault.nextTryAt, "The next try.", "The doctor first, then one job.", true)}</ol>`,
  });
}
/** A stopped run's task as a forge or folder reference, or null for a schedule's. */
const itemOfTask = (task) => (typeof task === "string" && /^(github|gitlab|forgejo|azure):/.test(task) ? task : null);

/** p-wfl-well: what happens when it works again, and what Let jobs go on does. */
export function faultWell(view) {
  const fault = faultShown(view);
  const over = fault !== null && fault.closedAt !== null;
  return wfCard({
    title: "When it works again",
    body: html`${over ? ui.banner({ status: closedWhy(fault) === "run" ? "ok" : "idle", icon: closedWhy(fault) === "run" ? "done" : "play", title: CLOSED[closedWhy(fault)].title(cap(faultPlace(fault, { viewer: !operatorOf(view) }))), body: html`${exactTimeHtml(fault.closedAt)}. ${CLOSED[closedWhy(fault)].said}, and ${plural(fault.runs.filter((run) => run.backAt !== null && run.gone !== true).length, "stopped task goes", "stopped tasks go")} on.` }) : null}${note("One run that gets through closes the request by itself, and all its tasks go on. Nobody adds a label, presses Retry or answers for a single task.")}<h3 class="wf-h3">Let jobs go on</h3><ul class="confirm__list"><li>They start in their old order, each under its own limits</li><li>Stopped runs in a row with the same fault stop it again</li></ul>`,
  });
}

/** p-wfl-tasks: each task that waits, the oldest first. */
export function faultTasks(view) {
  const fault = faultShown(view);
  if (fault === null) return empty(view, "What waits");
  const { stopped, held, count } = waitsOf(view, fault);
  const waitsFor = `waits for ${faultNoun(fault, { viewer: !operatorOf(view) }).replace(/^A/, "a")}`;
  // In the order they go again: by when each came in line.
  const rows = [
    ...stopped.map(({ run, row }) => ({ born: run.born, cells: [ref(row === null ? (itemOfTask(run.task) === null ? runLink(run.job) : taskOf(view, { item: run.task })) : taskOf(view, row), row === null ? run.job : itemOf(row) ?? run.job), said(html`stopped at ${clockHtml(run.first, view.now)}${run.times > 1 ? `, tried ${run.times === 2 ? "once" : `${run.times - 1} times`} since` : null}`), said(fault.closedAt !== null ? "it goes on" : run.backAt === null ? "goes back in line within a minute" : waitsFor)] })),
    ...held.map((row) => ({ born: row.queuedAt, cells: [ref(taskOf(view, row), itemOf(row) ?? row.jobId), said(html`in line${Number.isSafeInteger(row.queuedAt) ? html` since ${clockHtml(row.queuedAt, view.now)}` : null}, never started`), said(waitsFor)] })),
  ].sort((a, b) => (a.born ?? 0) - (b.born ?? 0)).map(({ cells }, i) => [String(i + 1), ...cells]);
  const heads = [{ name: "Place" }, "Task", "What happened", "What its page says"];
  const SHOWN = rows.length > 5 ? 4 : 5;
  return wfCard({
    title: "What waits", sub: `${plural(count, "task")}, one request`,
    body: html`${rowsOf(view) === null ? note("Which jobs wait could not be read, so only the stopped ones are here.") : null}${rows.length === 0 ? note("No task waits for it.") : tableOf("The tasks that wait for this fault", heads, rows.slice(0, SHOWN))}${rows.length > SHOWN ? foldHtml(`${rows.length - SHOWN} more`, tableOf("The other tasks that wait for this fault", heads, rows.slice(SHOWN))) : null}${note("They go on in this order. A task that stopped uses no round, and its issue has one comment that says it waits and goes on by itself.")}${note("A run that went on from a question, an approval or a crash does not go again by itself: it asks you about its own task.")}`,
  });
}

/** p-wfl-share: which jobs wait for which fault. */
export const faultShare = () => wfCard({
  title: "What stops, for which fault",
  body: tableOf("What stops, for which fault", ["The stopped runs share", "What waits", "What goes on"], [
    [html`<b>A machine</b>`, said("jobs that would run there"), said("jobs on every other machine")], [html`<b>A plan or an API key</b>`, said("jobs that need it"), said("a mixed pool draws one of its other models")],
    [html`<b>An automation</b>`, said("that automation's jobs"), said("everything else")], [html`<b>A forge</b>`, said("jobs for that forge"), said("the other forges, and folders on a machine")],
    [html`<b>Two of these</b>`, said("jobs that need both"), said("jobs that need one of them. They show which one it is")],
  ]),
});

const SETTINGS = Object.freeze([["runs", "PI_FAULT_RUNS", "The same fault, in a row", 0], ["first", "PI_FAULT_FIRST_TRY_MINUTES", "First try after, minutes", 1], ["every", "PI_FAULT_TRY_EVERY_MINUTES", "Then a try every, minutes", 1]]);
/** p-wfl-set: the three settings, as this deployment has them, and where they are changed. */
export function faultSet(view) {
  const at = view.data?.faultSettings ?? view.data?.snapshot?.faults?.settings ?? faultSettingsOf({});
  const hosts = settingHosts(view);
  return wfCard({
    title: "When it steps in", sub: at.runs === 0 ? "switched off" : null,
    body: html`${props(SETTINGS.map(([field, key, label]) => [label, html`${field === "runs" && at.runs === 0 ? "off" : String(at[field])} <span class="code">${key}</span>`]))}${note("Each worker reads its own machine's. In a row means of two tasks or more, and 0 switches it off. From the second day on it tries at most every 6 hours.")}${canAct(view) && hosts.length > 0 ? foldHtml("Change one", html`${SETTINGS.map(([field, key, label, min]) => hostSettingForm(view, { id: `fault-${field}`, key, hosts, number: { min, max: 100_000 }, value: String(at[field]), label }))}`) : null}`,
  });
}

/** p-wfl-where: where else a person meets it. */
export function faultElsewhere(view) {
  const fault = faultShown(view);
  const row = (where, tone, title, more) => html`<li><span class="wq-pill tone-${tone}">${where}</span><span><b>${title}</b><small>${more}</small></span></li>`;
  return wfCard({
    title: "Where else it shows",
    body: html`<ul class="wq-lines">${row("Home", "attention", fault === null || fault.closedAt !== null ? "Tasks wait for one fault" : `${tasks(waitsOf(view, fault).count)} for ${faultNoun(fault, { viewer: !operatorOf(view) }).replace(/^A/, "one")}`, "One line, with this request behind it.")}${row("Board", "idle", "In line, with what it waits for", "The tasks keep their lane. None moves to Needs you.")}${row("The issue", "idle", "One comment", "It says that the task waits and goes on by itself. It is edited when it does.")}</ul>`,
  });
}

/** p-wfl-states: every state, in the card's order and words. */
export function faultStates(view) {
  const you = operatorOf(view);
  const fix = itemMark({ kind: "fault" }, { viewer: !you }), run = ui.mark("run");
  return wfCard({
    title: "In every state",
    body: html`<div class="stts">${[
      [null, "One task fails alone", "It is tried again, and then it asks you about that task."], [null, "Never a fault", "A failed test, a limit that was reached, a question, or a rule that said no."],
      [fix, "The doctor found it", "Its finding leads the request, with the button that fixes it."], [run, "A plan is used up", "Not a request. Jobs wait until it resets, or a pool draws another model."],
      [fix, "Nothing changed before it", "It says so. Then the provider or the machine is the first place to look."], [fix, "A secret can't be read", "Every next job would be refused for it, so this is one fault too. Nothing was spent."],
      [fix, "Two faults at once", "Two requests, one for each. A task that needs both waits for one and then for the other."], [run, "It is being tried", "One job runs as the try. The others wait for how it ends."],
      [fix, "It came back", "The same request opens again within a day, and says how often."], [null, "A read-only console", "The request, without its buttons."],
      [null, "As a viewer", "Tasks wait for a fault on a machine. Not what the provider said."], [null, "Switched off", "Each job is tried and fails alone."],
    ].map(([mark, title, text]) => tile(title, text, mark ?? ui.mark()))}</div>`,
  });
}
