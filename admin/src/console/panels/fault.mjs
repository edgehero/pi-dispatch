/**
 * Issue #1580, drawn calm since #1719 (the WorkFaultCalm card): one request for one fault (`/parked/fault?id=`): what several stopped runs share, what the machine or the
 * provider said, what changed just before, what pi-dispatch did by itself, which tasks wait, and three things a person may do. No task
 * owns it, so it has an address of its own under Needs you, whose list and Home hold the one item (`faultNeedItem`).
 *
 * Drawn from the snapshot's `faults` (`faults-view.mjs`) and its waiting rows; what changed is an operator's own read of the audit log. A
 * viewer reads that tasks wait, for what kind of fault, since when and what was tried: never what was said, found or changed, or by whom.
 */
import { FAULT_WINDOW_MS } from "@edgehero/pi-dispatch/fault-judge";
import { findingOf } from "@edgehero/pi-dispatch/fault-reasons";
import { FAULT_OVER_SHOWN_MS, faultCauseNoun, faultId, faultJobs, faultNoun, faultOfId, faultPlace, faultSettingsOf, faultWaits, faultsUnread, openFaultsOf } from "../../faults-view.mjs";
import { plural, shortRef } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { CALM_WORDS, needCalmHtml, needsGround } from "../needs-calm.mjs";
import { NEED_READ_ONLY_TEXT, NEED_WHY } from "../needs-you.mjs";
import { wfCard } from "./automation-page.mjs";
import { ageText, canAct, clockHtml, count, dayText, exactTimeHtml, hostAskBlocked, hostOperation, hostSettingForm, settingHosts, usdText, waitingFloor } from "./common.mjs";
import { act, itemOf, jobTitle, note, operatorOf, said, tableOf, taskOf } from "./fleet-parts.mjs";
import { ptagHtml } from "./frame.mjs";
import { titleOf } from "./tasks.mjs";

const NONE = "No fault holds any job now.";
const GONE = "This fault is not kept any more: one that is over is kept for a week.";
const UNREAD = "The faults could not be read. The next refresh tries again.";
/** A kind of thing at the start of a sentence; a name keeps its own first letter. */
const cap = (words) => (/^(a|an|the) /.test(words) ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : words);
const capital = (words) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
const list = (value) => (Array.isArray(value) ? value : []);

/** The fault this page is of: the one its address names, or the one that is open longest; null for none. */
export const faultShown = (view) => (faultId(view.query?.id) === null ? openFaultsOf(view.data?.snapshot)[0] ?? null : faultOfId(view.data?.snapshot, view.query.id));
const waitingOfView = (view) => view.data?.snapshot?.waiting ?? view.data?.waiting ?? null;
const rowsOf = (view) => { const w = waitingOfView(view); return Array.isArray(w?.rows) ? w.rows : null; };
/** What waits for it, and `read`: whether every waiting job was read. Where a list, a queue or all of it was not, what is known is the least there is, and none is no nothing. */
const waitsOf = (view, fault) => ({ ...faultWaits(fault, rowsOf(view)), read: rowsOf(view) !== null && waitingFloor(waitingOfView(view)) === null });
const tasks = ({ count, read }) => (count > 0 ? `${read ? "" : "at least "}${plural(count, "task waits", "tasks wait")}` : read ? "no task waits" : "how many tasks wait is not known");
/** Every job that would hit it, for who reads it: "Every job on mini1". */
const jobsWords = (view, fault) => (operatorOf(view) ? faultJobs(fault, { short: true }) : fault.cause === "provider" ? "with a model provider" : fault.cause === "forge" ? "for a forge" : fault.cause === "setup" ? "of an automation" : "on a machine");
/** The page's title: "Every job on mini1 stops for the same fault". */
export function faultTitle(view) {
  const fault = faultShown(view);
  return fault === null ? "One fault, one request" : fault.closedAt === null ? `Every job ${jobsWords(view, fault)} stops for the same fault` : `${cap(faultPlace(fault, { viewer: !operatorOf(view) }))}: the fault is over`;
}
/** Under the title, for its page's head. */
export function faultLead(view) {
  const fault = faultShown(view);
  if (fault === null) return view.data?.readFailed === true || faultsUnread(view.data?.snapshot) ? UNREAD : view.query?.id ? GONE : NONE;
  return fault.closedAt !== null ? "Its tasks go on, and nothing is left to do" : `${capital(tasks(waitsOf(view, fault)))}, and nothing more is spent`;
}

/** The page's head: its title and its crumb. How many wait is the request's to say, so only a page with none says why there. */
export function faultHead(view) {
  const fault = faultShown(view);
  return { title: faultTitle(view), description: fault === null || fault.closedAt !== null ? faultLead(view) : null, crumb: fault === null ? "One fault" : faultPlace(fault, { viewer: !operatorOf(view) }) };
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
const nextWords = (view, fault, { count, read }) => {
  if (fault.trying !== null) return "One job is trying it now.";
  if (count === 0 && read) return "Nothing waits for it, so no job tries it. One that comes tries it first, and after a day without any it is over.";
  const when = Number.isFinite(view.now) && fault.nextTryAt <= view.now ? "within minutes" : html`at ${clockHtml(fault.nextTryAt, view.now)}`;
  // On the first day no job starts while the doctor finds something (fault-hold.mjs).
  const found = fault.doctor?.finding && fault.nextTryAt - fault.openedAt < FAULT_WINDOW_MS;
  return html`${found ? html`The doctor looks again ${when}, and one job tries it once that finds nothing` : html`It tries one job by itself ${when}`}. If that one gets through, ${!read ? "every task that waits goes" : count === 1 ? "the task goes" : `all ${count} go`} on and this closes.`;
};

/** The one item of a fault on Needs you and on Home (`needsItemsOf`). */
export function faultNeedItem(view, fault) {
  const you = operatorOf(view), waits = waitsOf(view, fault);
  const href = hrefOf("fault", { id: fault.id });
  const place = faultPlace(fault, { viewer: !you });
  const finding = you ? findingNow(view, fault) : null;
  return {
    kind: "fault", ref: place, refHref: href, rowHref: href, prio: "blocking", at: fault.since, title: `Jobs stop ${jobsWords(view, fault)}: ${tasks(waits)} for one fault`,
    say: `${tasks(waits)} for one fault`, lead: finding !== null ? `${finding.label}.` : you && fault.said ? fault.said.text : null, quote: finding === null && you && Boolean(fault.said), by: finding === null && you && fault.said ? "What the last run got" : null,
    why: NEED_WHY.fault, todo: finding !== null ? "mend what the doctor found, and its tasks go on" : you ? "mend it, and its tasks go on by themselves" : "a person mends it, and its tasks go on by themselves", holds: waits.count === 0 ? null : `${waits.read ? "" : "at least "}${plural(waits.count, "task")}`,
    acts: html`${finding !== null && canAct(view) ? fixOf(view, finding) : actsOf(view, fault)}${ui.btn({ href, kind: ["sm", "ghost"], icon: "chev-r", label: "Open it" })}`,
    act: ui.btn({ href, kind: ["sm"], icon: "chev-r", label: "Open it" }),
  };
}

/** What the stopped runs share, in one line. */
function sharedWords(view, fault) {
  if (!operatorOf(view)) return faultCauseNoun(fault.cause).toLowerCase();
  const where = faultPlace(fault), noun = faultCauseNoun(fault.cause);
  const said = `${noun.charAt(0).toLowerCase()}${noun.slice(1)}`;
  return fault.cause === "provider" || fault.cause === "forge" ? `${said}, ${where}` : fault.cause === "setup" ? `the setup of ${where}` : fault.cause === "unknown" ? said : `${said} on ${where}`;
}

const TRY_SAID = Object.freeze({
  fault: ["One job tried, and stopped", "The same fault."], good: ["One job tried, and got through", null], unclear: ["One job tried", "It ended for something else, so the fault may still be there."],
  waited: ["One job was to try", "It had to wait for something else, so nothing was tried."], doctor: ["The doctor looked", "It found something, so no job was paid for."],
});
/** What ended it. A run that got through is the one proof that it works again. */
const CLOSED = Object.freeze({
  run: { title: (place) => `${place} works again`, story: "It works again", said: "One job got through" }, person: { title: () => "A person let its jobs go on", story: "A person let its jobs go on", said: "Nothing has said yet that it works again" },
  gone: { title: () => "Its machine has not looked for a day", story: "Its machine had not looked for a day", said: "Nothing waits for that machine any more" }, off: { title: () => "Stopping for one fault was switched off", story: "It was switched off", said: "Each job is tried alone again" },
  idle: { title: () => "Nothing waited for it for a day", story: "Nothing had waited for it for a day", said: "Its tasks were cancelled, or their automation was changed" },
});
const closedWhy = (fault) => (Object.hasOwn(CLOSED, fault.closedBy?.why ?? "") ? fault.closedBy.why : "run");

/**
 * Home's lines for the faults that a run ended (the card's "mini1 works again"): the good news, where the bad news stood. Each since its reader was last on a page that shows what is wrong
 * (`seen`, last-here.mjs, #1724), so nobody misses one, and of the last day for a page that does not know.
 */
export function faultOverLines(view) {
  const over = list(view.data?.snapshot?.faults?.rows).filter((fault) => fault?.closedAt !== null && closedWhy(fault) === "run" && Number.isFinite(view.now) && (Number.isSafeInteger(view.query?.seen) ? fault.closedAt > view.query.seen : view.now - fault.closedAt < FAULT_OVER_SHOWN_MS));
  return over.length === 0 ? null : over.slice(0, 3).map((fault) => html`<p class="fl__h tone-ok"><span class="dot"></span><span><a class="link" href="${hrefOf("fault", { id: fault.id })}">${CLOSED.run.title(cap(faultPlace(fault, { viewer: !operatorOf(view) })))}</a> since ${clockHtml(fault.closedAt, view.now)}: every task that waited for it goes on.</span></p>`);
}

/**
 * What works again and refused work meanwhile (issue #1724), as rows of a `lineList`: since when, which work, and Run it again. It stays until its reader was on a page that shows what is wrong
 * (`seen`, last-here.mjs), a day where that is not known, and it is no problem, so nothing counts it. Work that waits in line by now goes on by itself, so it is not named. A viewer reads
 * how much was refused and what kind of thing it was.
 */
export function repairedLines(view) {
  const waits = new Set((rowsOf(view) ?? []).map((row) => row.jobId));
  const operator = operatorOf(view);
  const from = Number.isSafeInteger(view.query?.seen) ? view.query.seen : view.now - FAULT_OVER_SHOWN_MS;
  return list(view.data?.snapshot?.faults?.repaired).filter((row) => Number.isFinite(view.now) && row.since > from).map((row) => ({ ...row, runs: row.runs.filter((run) => !waits.has(run.job)) })).filter((row) => row.runs.length > 0).slice(0, REPAIRED_SHOWN).flatMap((row) => {
    const can = "refused meanwhile, and can run now";
    const again = (run) => act(view, "rerun", "Run it again", [["jobId", run.run]], { icon: "rerun" });
    const nameOf = (run) => (operator && itemOfTask(run.task) !== null ? jobTitle(view, { item: run.task }) : null);
    const href = (run) => (itemOfTask(run.task) === null ? null : hrefOf("task", { item: run.task }));
    const line = (what, more = {}) => ({ mark: ui.mark("ready", { word: "Works again" }), title: `${cap(faultPlace(row, { viewer: !operator }))} works again`, small: html`Since ${clockHtml(row.since, view.now)}. ${what} ${can}.`, ...more });
    const [first] = row.runs, name = nameOf(first);
    if (row.runs.length === 1) return [line(name === null ? "1 job was" : html`${name} was`, operator ? { href: href(first), button: again(first) } : {})];
    // Several: each on a line of its own, which leads to its task and has its own button. Those with no task to name are counted.
    const named = operator ? row.runs.filter((run) => nameOf(run) !== null).slice(0, REPAIRED_NAMED) : [];
    return [line(`${count(row.runs.length)} jobs were`), ...named.map((run) => ({ title: nameOf(run), small: "It can run now.", href: href(run), button: again(run) }))];
  });
}
const REPAIRED_SHOWN = 3, REPAIRED_NAMED = 3;

/** A stopped run's task as a forge or folder reference, or null for a schedule's. */
const itemOfTask = (task) => (typeof task === "string" && /^(github|gitlab|forgejo|azure):/.test(task) ? task : null);
/** The tasks that wait, in the order they go again: `[{ born, item, job, project, say }]`, by when each came in line. */
function inOrder(view, fault) {
  const { stopped, held } = waitsOf(view, fault);
  const at = (ms) => clockHtml(ms, view.now);
  return [
    ...stopped.map(({ run, row }) => ({ born: run.born, item: (row === null ? null : itemOf(row)) ?? itemOfTask(run.task), job: run.job, project: row?.project ?? null, say: html`stopped at ${at(run.first)}${run.times > 1 ? `, tried ${run.times === 2 ? "once" : `${run.times - 1} times`} since` : null}` })),
    ...held.map((row) => ({ born: row.queuedAt, item: itemOf(row), job: row.jobId, project: row.project ?? null, say: html`in line${Number.isSafeInteger(row.queuedAt) ? html` since ${at(row.queuedAt)}` : null}` })),
  ].sort((a, b) => (a.born ?? 0) - (b.born ?? 0));
}
/** The tasks this page names, for the one read of their titles (`pages.mjs`). */
export function faultItems(data, query) {
  const view = { data, query }, fault = faultShown(view);
  return fault === null ? [] : [...new Set(inOrder(view, fault).map((one) => one.item).filter((item) => typeof item === "string"))];
}
/** A waiting task as a person names it: its title where an operator reads it, else its reference. */
const nameOf = (view, one) => (one.item === null ? one.job : titleOf(view, one.item) ?? shortRef(one.item));

/** Where each run of a lane stands in the picture, and how it ended. */
const DOTS = Object.freeze({ good: "ok", stopped: "bad", try: "bad" });
const NIGHT = Object.freeze({ left: 56, right: 308, top: 48, row: 34, dot: 5 });
const HOUR_MS = 3_600_000;
/** The picture of a request: a line for each machine (or provider, or forge) with the runs that ended there, by when. Null where fewer than two runs of one are kept. */
function nightHtml(view, fault) {
  const lanes = list(fault.night);
  if (lanes.length === 0 || !Number.isFinite(view.now)) return null;
  const ends = lanes.flatMap((lane) => lane.runs.map((run) => run.at));
  if (ends.length < 2) return null;
  const changed = list(view.data?.faultChanges?.rows).at(0)?.at ?? null;
  const from = Math.floor((Math.min(...ends) - 10 * 60_000) / HOUR_MS) * HOUR_MS;
  const to = Math.max(from + HOUR_MS, Math.ceil(Math.max(...ends, fault.closedAt ?? view.now) / HOUR_MS) * HOUR_MS);
  const x = (at) => Number((NIGHT.left + 10 + (at - from) / (to - from) * (NIGHT.right - NIGHT.left - 20)).toFixed(1));
  const y = (i) => NIGHT.top + i * NIGHT.row;
  const step = [1, 2, 3, 6, 12, 24, 48, 96, 168].find((hours) => (to - from) / HOUR_MS / hours <= 4) ?? 336;
  const ticks = []; for (let at = from; at <= to; at += step * HOUR_MS) ticks.push(at);
  const bottom = y(lanes.length - 1) + 32;
  const marked = Number.isSafeInteger(changed) && changed >= from && changed <= to ? changed : null;
  const day = to - from > 36 * HOUR_MS;
  const words = lanes.map((lane) => { const n = (end) => lane.runs.filter((run) => run.end === end).length; return `${lane.name}: ${count(n("good"))} completed, ${count(n("stopped"))} stopped, ${plural(n("try"), "try", "tries")}`; }).join(". ");
  const dot = (lane, i, run) => html`<circle class="${DOTS[run.end]}" cx="${x(run.at)}" cy="${y(i)}" r="${NIGHT.dot}"/>${run.end === "try" ? html`<circle class="bg" cx="${x(run.at)}" cy="${y(i)}" r="2.6"/>` : null}`;
  return html`<figure class="rq-f"><svg class="ny-img" viewBox="0 0 320 ${bottom + 8}" role="img" aria-label="${words}"><rect class="bg" x="0" y="0" width="320" height="${bottom + 8}"/>${lanes.map((lane, i) => html`<rect class="ln" x="${NIGHT.left}" y="${y(i) - 9}" width="${NIGHT.right - NIGHT.left}" height="18" rx="9"/><text class="t b" x="8" y="${y(i) + 4}">${lane.name.length > 8 ? `${lane.name.slice(0, 7)}\u2026` : lane.name}<title>${lane.name}</title></text>`)}${marked === null ? null : html`<rect class="av" x="${x(marked) - 1}" y="26" width="2" height="${y(lanes.length - 1) - 12}"/><text class="t b" x="${x(marked)}" y="19" text-anchor="${x(marked) > 230 ? "end" : x(marked) < 90 ? "start" : "middle"}"><tspan data-axis-at="${marked}">${utcClock(marked)}</tspan>, a change</text>`}${lanes.map((lane, i) => ["good", "stopped", "try"].map((end) => lane.runs.filter((run) => run.end === end).map((run) => dot(lane, i, run))))}${ticks.map((at, i) => html`<text class="t f" x="${x(at)}" y="${bottom}" text-anchor="${i === 0 ? "start" : x(at) > 290 ? "end" : "middle"}" data-axis-at="${at}"${day ? html` data-axis="day"` : null}>${day ? dayText(new Date(at).toISOString().slice(0, 10)) : utcClock(at)}</text>`)}</svg><figcaption>Green completed, red stopped for this fault, and a ring is a try.</figcaption></figure>`;
}
const utcClock = (at) => new Date(at).toISOString().slice(11, 16);

/** What changed just before, as sentences: an operator's alone. */
function changedHtml(view, fault) {
  const at = (ms) => clockHtml(ms, view.now);
  const read = view.data?.faultChanges;
  const around = html`${fault.goodAt === null ? null : html`The last run that completed was at ${at(fault.goodAt)}. `}The first one stopped at ${at(fault.since)}.${fault.elsewhere > 0 ? ` ${plural(fault.elsewhere, "run")} without ${sharedWords(view, fault)} completed since.` : null}`;
  if (!read || read.unread) return html`<p>What changed before it could not be read. The next refresh tries again.</p><p>${around}</p>`;
  if (read.rows.length === 0) return html`<p>Nothing changed through pi-dispatch before it. Look at the provider or the machine first.</p><p>${around}</p>`;
  return html`<p>${read.rows.map((one, i) => html`${i > 0 ? " " : null}At ${at(one.at)} ${one.who ?? "someone"}: <b>${one.what}</b>.`)} ${around}</p>${read.more ? html`<p class="ny__s"><a class="link" href="${hrefOf("audit")}">The audit log</a> has the changes before these.</p>` : null}<p class="ny__s">A change someone made in a file directly is not in this list.</p>`;
}

/** What happened, in order: what changed, what stopped, and what pi-dispatch did by itself. */
function storyOf(view, fault) {
  const at = (ms) => clockHtml(ms, view.now), over = fault.closedAt !== null;
  const others = fault.firsts.slice(1);
  const attempt = (one, title = null) => { const [name, text] = TRY_SAID[one.said] ?? TRY_SAID.unclear; return { at: at(one.at), kind: one.said === "doctor" ? "doctor" : "rerun", title: title ?? name, text: title === null ? text : null }; };
  // A look by the doctor and a job that had to wait are no tries: nothing ran.
  const ran = (one) => one.said !== "doctor" && one.said !== "waited";
  const between = fault.tries.slice(1, -1), more = between.filter(ran), looks = between.filter((one) => one.said === "doctor").length, held = between.length - more.length - looks;
  const same = more.length > 0 && ran(fault.tries.at(-1)) && more.every((one) => one.said === fault.tries.at(-1).said);
  const middle = () => ({
    at: at(between[0].at), kind: more.length > 0 || looks === 0 ? "rerun" : "doctor", title: more.length > 0 ? plural(more.length, "more try", "more tries") : looks > 0 ? `The doctor looked ${plural(looks, "more time")}` : `${plural(held, "more job")} had to wait`,
    text: [more.length > 1 && more.some((one) => one.said !== more[0].said) ? "They ended in different ways." : null, more.length > 0 ? "Never more than one job at a time." : null, looks === 0 ? null : more.length > 0 ? `The doctor looked ${plural(looks, "time")} too and found something.` : "It found something, so no job was paid for.", held === 0 ? null : looks + more.length > 0 ? `${plural(held, "job")} had to wait for something else.` : "Nothing was tried."].filter((words) => words !== null).join(" "),
  });
  const trying = fault.trying === null ? null : fault.runs.find((run) => fault.trying.run === run.run || String(fault.trying.run ?? "").startsWith(run.job)) ?? null;
  return ui.story([
    ...(operatorOf(view) ? [...list(view.data?.faultChanges?.rows)].reverse().map((one) => ({ at: at(one.at), kind: "config", title: one.what, text: one.who === null || one.who === undefined ? null : `by ${one.who}` })) : []),
    { at: at(fault.since), kind: "attention", title: "A run stopped", text: others.length === 0 ? null : html`Then ${others.map((ms, i) => html`${i === 0 ? null : i === others.length - 1 ? " and " : ", "}one at ${at(ms)}`)}, each of another task.` },
    { at: at(fault.openedAt), kind: "pause", title: `No more jobs start ${jobsWords(view, fault)}`, text: `${count(fault.firsts.length)} in a row is one fault.` },
    ...(fault.tries.length === 0 ? [] : [attempt(fault.tries[0])]),
    ...(between.length === 0 ? [] : [middle()]),
    ...(fault.tries.length < 2 ? [] : [attempt(fault.tries.at(-1), same ? `Try ${count(fault.tries.filter(ran).length)} ended the same` : null)]),
    ...(over ? [{ at: at(fault.closedAt), kind: closedWhy(fault) === "run" ? "done" : "play", title: CLOSED[closedWhy(fault)].story, text: "Its tasks go on, the oldest first." }] : []),
    ...(over || fault.trying === null ? [] : [{ at: null, kind: "rerun", title: "One job is trying it now", text: html`${trying === null || itemOfTask(trying.task) === null ? null : html`${taskOf(view, { item: trying.task })}, `}${Number.isFinite(view.now) ? `for ${ageText(Math.max(0, view.now - fault.trying.at))}` : ""}. The others wait for how it ends.` }]),
  ]);
}

/** The three things a person may do, one of them picked, behind one button that opens its preview; the doctor's own fix over them. */
function answerHtml(view, fault, finding) {
  if (!canAct(view)) return view.readOnly && operatorOf(view) ? html`<p class="ny__s">${NEED_READ_ONLY_TEXT}</p>` : null;
  const host = fault.parts.host, { count: waiting, read } = waitsOf(view, fault), first = inOrder(view, fault)[0] ?? null;
  const none = waiting === 0 && read, all = !read ? "every task that waits goes on" : waiting === 1 ? "the task goes on" : `all ${count(waiting)} go on`;
  const options = [
    ...(fault.trying !== null ? [] : [{ value: "try", action: "fault-try", hidden: [["fault", fault.id]], picked: finding === null, label: "Try one job now", effect: none ? "Nothing waits now, so the next job that comes tries it. When it gets through, this closes." : `${first === null ? "The first in line" : nameOf(view, first)} goes first. When it gets through, ${all} and this closes.` }]),
    ...(host === null || hostAskBlocked(view, host) !== null ? [] : [{ value: "doctor", action: "host-doctor", hidden: [["host", host]], label: "Run the doctor", effect: `It checks ${host} again. It asks no model, so it costs nothing.` }]),
    { value: "go-on", action: "fault-go-on", hidden: [["fault", fault.id]], label: none ? "Let jobs go on" : "Let all of them go on", effect: `${none ? "Jobs start again as they come." : "They start in their old order."} Runs in a row with the same fault stop it again.` },
  ];
  return html`${finding === null ? null : ui.banner({ status: "attention", sm: true, title: `The doctor found it: ${finding.label}`, body: html`${finding.host}, ${exactTimeHtml(finding.at)}`, actions: fixOf(view, finding) })}${ui.requestForm({ action: options[0].action, options, id: "fault-do", submit: "Preview it", icon: "chev-r" })}`;
}

/** `p-wflc-ask`: the request, as every request is drawn; one that is over says what ended it. */
export function faultAsk(view) {
  const fault = faultShown(view);
  if (fault === null) return wfCard({ title: "No fault holds a job", body: note(faultLead(view)) });
  const you = operatorOf(view), waits = waitsOf(view, fault), over = fault.closedAt !== null;
  if (over) {
    const why = closedWhy(fault), back = fault.runs.filter((run) => run.backAt !== null && run.gone !== true).length;
    return wfCard({ title: "What happened", body: html`${ui.banner({ status: why === "run" ? "ok" : "idle", icon: why === "run" ? "done" : "play", title: CLOSED[why].title(cap(faultPlace(fault, { viewer: !you }))), body: html`${exactTimeHtml(fault.closedAt)}. ${CLOSED[why].said}, and ${plural(back, "stopped task goes", "stopped tasks go")} on.` })}${storyOf(view, fault)}<p class="ny__s">${costWords(fault)}</p>` });
  }
  const finding = you ? findingNow(view, fault) : null;
  const ways = answerHtml(view, fault, finding);
  const last = you ? [...fault.runs].sort((a, b) => b.at - a.at)[0] ?? null : null;
  const lead = `${count(fault.firsts.length)} runs in a row stopped for the same cause. So pi-dispatch starts no more jobs ${jobsWords(view, fault)}, and ${tasks(waits)}. That costs nothing.${fault.again > 0 ? ` It came back: this opened again ${fault.again === 1 ? "once" : `${count(fault.again)} times`} within a day of being over.` : ""}`;
  const found = !you ? html`<h3>What they share</h3><p>${cap(sharedWords(view, fault))}. What was said, and what changed before it, an operator reads.</p>` : html`<h3>What changed just before</h3>${changedHtml(view, fault)}${fault.said === null ? null : html`<h3>What the last run got</h3><p><code>${fault.said.text}</code></p>`}${fault.parts.image === null ? null : html`<p class="ny__s">The image: <code>${fault.parts.image}</code></p>`}<p class="rq-k">${fault.parts.host === null ? null : html`<a class="link" href="${hrefOf("host", { name: fault.parts.host })}">${fault.parts.host}</a>`}${last === null ? null : html`<a class="link" href="${hrefOf("run", { id: last.run })}">The last run it stopped</a>`}</p>`;
  const item = { kind: "fault", ref: faultPlace(fault, { viewer: !you }), at: fault.since, title: null, lead, fold: you ? nightHtml(view, fault) : null, why: null, todo: null };
  const under = html`<h3>If you do nothing</h3><p>${nextWords(view, fault, waits)}</p><p>No task used one of its rounds. ${costWords(fault)}</p>`;
  return needsGround("Needs you", needCalmHtml(item, { now: view.now, viewer: !you, heading: false, parts: { ways, found }, story: storyOf(view, fault), under, out: html`<span class="rq-at">${ui.icon(fault.parts?.host || !you ? "fleet" : "plug", { size: "sm" })}${faultPlace(fault, { viewer: !you })}</span>`, asks: "pi-dispatch asks", named: ways === null ? "" : CALM_WORDS.answer }), { tone: "parked", n: 1 });
}
/** What its runs cost, its tries apart. */
function costWords(fault) {
  const tried = fault.tries.filter((one) => one.run !== null && one.said !== "waited").length, runs = Math.max(0, fault.attempts - tried);
  return `The ${plural(runs, "run")}${tried === 0 ? "" : ` and ${plural(tried, "try", "tries")}`} cost ${usdText(fault.costMicros)}.`;
}

/** `p-wflc-waits`: each task that waits, in the order they go again; once the fault is over, the ones that it stopped and that go on. */
const SHOWN = 4;
export function faultTasks(view) {
  const fault = faultShown(view);
  if (fault === null) return null;
  const over = fault.closedAt !== null, rows = inOrder(view, fault), { read } = waitsOf(view, fault);
  // The same three as the request above it: all read, read in part, or not read at all.
  const lost = read || over ? null : rowsOf(view) !== null ? "Not every job that waits could be read, so some may be missing here." : "Which jobs wait could not be read, so only the stopped ones are here.";
  if (over && rows.length === 0) return null;
  const line = (one, i) => ({ mark: over ? "done" : "clock", title: nameOf(view, one), small: html`${one.say}${over ? ", goes on" : i === 0 ? ", goes first" : null}`, href: one.item === null ? null : hrefOf("task", { item: one.item }), end: ptagHtml(one.project, view.data?.snapshot, { cut: true }) });
  return wfCard({
    title: over ? "What goes on" : "What waits", sub: rows.length === 0 ? null : `${lost === null ? "" : "at least "}${plural(rows.length, "task")}${rows.length > 1 ? ", in this order" : ""}`,
    body: html`${lost === null ? null : note(lost)}${rows.length === 0 ? lost === null ? note("No task waits for it.") : null : ui.lineList(rows.slice(0, SHOWN).map(line), { say: true })}${rows.length > SHOWN ? html`<details class="cl-d"><summary class="cl-more">${count(rows.length - SHOWN)} more</summary>${ui.lineList(rows.slice(SHOWN).map((one, i) => line(one, i + SHOWN)), { say: true })}</details>` : null}`,
  });
}

/** `p-wflc-then`: what follows when a job gets through. */
export function faultThen(view) {
  const fault = faultShown(view);
  if (fault === null || fault.closedAt !== null) return null;
  const { count: waiting, read } = waitsOf(view, fault), first = inOrder(view, fault)[0] ?? null;
  const next = waiting === 0 && read ? { state: "to", title: "Jobs start again", small: "none waits now" } : { state: "to", title: !read ? "Every task goes on" : waiting === 1 ? "The task goes on" : `All ${count(waiting)} go on`, small: "in their old order" };
  return wfCard({ title: "When a job gets through", body: ui.stepRow([
    { state: fault.trying === null ? "to" : "now", title: fault.trying === null ? "One job tries" : "One job is trying", small: first === null || fault.trying !== null ? null : nameOf(view, first) }, { state: "to", title: "It gets through", small: "the fault is over" },
    next, { state: "done", title: "This closes", small: "Home says that it works again" },
  ]) });
}

const SETTINGS = Object.freeze([["runs", "PI_FAULT_RUNS", "The same fault in a row", 0, "time"], ["first", "PI_FAULT_FIRST_TRY_MINUTES", "The first try after", 1, "minute"], ["every", "PI_FAULT_TRY_EVERY_MINUTES", "Then a try every", 1, "minute"]]);
/** Whether this reader may change them, and on which machines. */
const mayChange = (view) => canAct(view) && settingHosts(view).length > 0;
/** `p-wflc-set`: the three settings, as this deployment has them. */
export function faultSet(view) {
  const at = view.data?.faultSettings ?? view.data?.snapshot?.faults?.settings ?? faultSettingsOf({});
  const change = mayChange(view);
  return wfCard({
    title: "When it steps in", sub: at.runs === 0 ? "switched off: each job is tried and fails alone" : null, end: change ? html`<a class="link" href="#fault-set">Change</a>` : null,
    body: ui.setLines(SETTINGS.map(([field, , label, , word]) => ({ name: label, value: field === "runs" && at.runs === 0 ? "off" : plural(at[field], word), strong: true, href: change ? "#fault-set" : null }))),
  });
}

/** Which jobs wait for which fault. */
const shareHtml = () => html`${tableOf("What stops, for which fault", ["The stopped runs share", "What waits", "What goes on"], [
  [html`<b>A machine</b>`, said("jobs that would run there"), said("jobs on every other machine")], [html`<b>A plan or an API key</b>`, said("jobs that need it"), said("a mixed pool draws one of its other models")],
  [html`<b>An automation</b>`, said("that automation's jobs"), said("everything else")], [html`<b>A forge</b>`, said("jobs for that forge"), said("the other forges, and folders on a machine")],
  [html`<b>Two of these</b>`, said("jobs that need both"), said("jobs that need one of them. They show which one it is")],
])}${note("A failed test, a limit that was reached, a question or a rule that said no is never a fault.")}${note("One task that fails alone is tried again, and then asks you about that task.")}${note("A run that went on from a question, an approval or a crash does not go again by itself: it asks you about its own task.")}`;
/** Where else a person meets it. */
function whereHtml(view, fault) {
  const row = (where, tone, title, more) => html`<li><span class="wq-pill tone-${tone}">${where}</span><span><b>${title}</b><small>${more}</small></span></li>`;
  return html`<ul class="wq-lines">${row("Home", "attention", fault === null || fault.closedAt !== null ? "Tasks wait for one fault" : `${capital(tasks(waitsOf(view, fault)))} for ${faultNoun(fault, { viewer: !operatorOf(view) }).replace(/^A/, "one")}`, "One line, with this request behind it.")}${row("Board", "idle", "In line, with what it waits for", "The tasks keep their lane. None moves to Needs you.")}${row("The issue", "idle", "One comment", "It says that the task waits and goes on by itself. It is edited when it does.")}</ul>`;
}
/** `p-wflc-rest`: what else there is to read or change. */
export function faultRest(view) {
  const fault = faultShown(view), at = view.data?.faultSettings ?? view.data?.snapshot?.faults?.settings ?? faultSettingsOf({});
  const host = fault !== null && operatorOf(view) ? fault.parts.host : null;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "info", title: "What stops, for which fault", small: "a machine, a plan, a forge", body: shareHtml(), id: "fault-share" },
    { icon: "eye", title: "Where else it shows", small: "Home, the board, the issue", body: whereHtml(view, fault), id: "fault-where" },
    mayChange(view) ? { icon: "edit", title: "Change when it steps in", small: "on one machine or on all", id: "fault-set", body: html`${note("Each worker reads its own machine's. In a row means of two tasks or more, and 0 switches it off. From the second day on it tries at most every 6 hours.")}${SETTINGS.map(([field, key, label, min, word]) => hostSettingForm(view, { id: `fault-${field}`, key, hosts: settingHosts(view), number: { min, max: 100_000 }, value: String(at[field]), label: `${label}, ${word}s` }))}` } : null,
    host === null ? null : { icon: "fleet", title: `Open ${host}`, small: "its page", href: hrefOf("host", { name: host }) },
  ]) });
}
