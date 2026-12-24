/**
 * Issue #1394, drawn whole in #1361 (the WorkLocks card): the Locks view of Fleet (`/fleet/locks`): each named lock the triggers
 * file names (`run.locks`), the automations that name it, who holds it and who waits for it, one lock's line in full (`?lock=`, else
 * the first with a line), how a lock is set, and every state a lock can be in. Read from `readLocks` (`INT-NAMED-LOCK-KEYS`) and
 * the fleet snapshot (the live machines, the running jobs, the waiting rows). An operator may cancel a job that waits here, with
 * the same action every other page offers; a lock is set on an automation's page.
 *
 * A HOLDER THAT WAITS FOR AN ANSWER (issue #1567) runs nothing, and keeps a lock on something shared for a quarter of an hour at most:
 * its lock says so, with the question, since when, until when, and the line of `pause-part.mjs` with its own Free it now. A lock it gave
 * back meanwhile has no claim, so it is drawn free.
 */
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { props, tile, wfCard } from "./automation-page.mjs";
import { SHARED_LOCK_WAIT_MS } from "@edgehero/pi-dispatch/question-pause";
import { pauseLineHtml } from "../pause-part.mjs";
import { ageText, canAct, clockHtml, exactTimeHtml, hostPartCase, registryReadInPart, rowLastSeen, triggerNameAt } from "./common.mjs";
import { cancellable, jobAct, linkHost, list, note, operatorOf, ref, runLink, said, spaced, tableOf, taskName, taskOf } from "./fleet-parts.mjs";
import { answerWords, askMark, pausedJob, questionHref, questionWords } from "./paused-jobs.mjs";

/** The page's lock read, or null where it was not read. */
const locksOf = (view) => (view.data?.locks && typeof view.data.locks === "object" ? view.data.locks : null);
const triggerLink = (view, t) => html`<a class="link" href="${hrefOf("trigger", { index: t.index })}">${triggerNameAt(view, t.index, `row ${t.index + 1}`)}</a> (${t.type ?? "trigger"})`;
/**
 * Whether the machine `name` publishes a live row: "yes", "no", "unread" where its row, or the registry, was not read, which is never a
 * machine that stopped; or null where no machine has a row, as a machine alone may have none.
 */
function beatsOf(view, name) {
  const s = view.data?.snapshot;
  const rows = Array.isArray(s?.hostBudgets) ? s.hostBudgets : [];
  const read = rows.some((h) => h?.name === name && !rowLastSeen(s, h));
  if (!read && s?.queue?.fleetDegraded && (!registryReadInPart(s) || hostPartCase(s, name) !== null)) return "unread";
  return read ? "yes" : rows.length === 0 ? null : "no";
}
/**
 * The jobs whose container's stop did not take, as `<host>#<jobId>`: each host's budget lists them as orphans (`o`), and
 * such a job keeps its locks until the runtime says its container is gone.
 */
function orphanJobs(view) {
  const rows = view.data?.snapshot?.hostBudgets;
  return new Set((Array.isArray(rows) ? rows : []).flatMap((h) => (Array.isArray(h?.jobs) ? h.jobs : []).filter((j) => j?.o === true && typeof j.id === "string").map((j) => `${h.name}#${j.id}`)));
}

/**
 * A lock's state, in the States card's words: `free`, `held`, `unread` (Valkey answered its claim with an error, which is not
 * free), `host-stopped` (its holder's host publishes no live row), `host-unread` (whether it does was not read, which is never a
 * machine that stopped), `kept` (its holder's container was not confirmed gone: its host's budget lists the job as an orphan), `odd`
 * (a claim no worker writes), or `unknown` (Valkey did not answer).
 */
export function lockState(lock, { beats = null, orphans = new Set(), unreachable = false } = {}) {
  if (unreachable) return "unknown";
  if (lock.claimUnread === true) return "unread";
  if (lock.holderOdd) return "odd";
  if (!lock.holder) return "free";
  if (beats === "no") return "host-stopped";
  if (orphans.has(`${lock.holder.host}#${lock.holder.jobId}`)) return "kept";
  return beats === "unread" ? "host-unread" : "held";
}
/** The page's own words, for the ledger and the tests. */
export const LOCKS_WORDS = Object.freeze({
  about: "A lock runs the jobs of every automation that names it one at a time, in any repository, on any machine.",
  none: "No automation names a lock. One at a time with, on an automation's page, makes the jobs of every automation that names the same lock run one at a time.",
  unread: "The locks were not read for this page.",
  noHolders: "Valkey did not answer, so who holds and who waits is not known.",
  line: "Oldest first, by when the job was made: a retry from the console keeps its age. A waiting job holds no project slot, so its project's other jobs keep running.",
  nobody: "No job waits for it.",
  viewer: "Once its container has stopped, the lock is free. An operator can cancel the holder to free it now.",
  asks: `The ${SHARED_LOCK_WAIT_MS / 60_000} minutes count over all the questions of one run. Free it now closes the sandbox and leaves the question open.`,
  asksUnread: "What its worker says of the wait could not be read, so until when is not known here. Its question's own page says more once it can.",
  asksViewer: `The ${SHARED_LOCK_WAIT_MS / 60_000} minutes count over all the questions of one run. An operator can free it sooner; the question stays open.`,
  freeNow: "Cancel the holder to free the lock now; its claim goes when its container has stopped.",
  states: "A lock in every state",
});
/** What a lock's row says of its state where that is more than who holds it. */
const NOW_WORDS = Object.freeze({
  "host-stopped": "its machine stopped",
  "host-unread": "whether its machine still runs is not known: its row was not read",
  kept: "its container is not confirmed gone",
  odd: "a claim no worker wrote",
  unknown: "who holds it is not known",
  unread: "not read: Valkey answered with an error, so who holds it is not known",
});

/** What the page says where no lock could be read, or null where it has a read to draw. */
function unreadBody(view) {
  const read = locksOf(view);
  if (read === null) return note(LOCKS_WORDS.unread);
  if (read.unread) return ui.banner({ status: "attention", sm: true, title: "The triggers file could not be read", body: "Which locks exist is not known. Doctor on the console's machine names what to fix." });
  return null;
}

/** Whether Valkey did not answer for the locks: their names are the triggers file's, and nothing else of them is known. */
const outage = (view) => locksOf(view)?.unreachable === true;
const stateOf = (view, lock) => lockState(lock, { beats: lock.holder ? beatsOf(view, lock.holder.host) : null, orphans: orphanJobs(view), unreachable: locksOf(view)?.unreachable === true });
/** The wait of the job that holds `lock`, where it waits paused for an answer; null for every other lock and state. */
function askingHolder(view, lock, state) {
  const waits = state === "held" || state === "host-unread" ? pausedJob(view, lock.holder.jobId) : null;
  // Its worker writes its word after it gave its locks back: one that names none is newer than the claim this page read.
  return waits !== null && waits.pause !== null && waits.pause.lock === null ? null : waits;
}
/** Until when a paused job keeps what it holds, or how long at most where its worker's word was not read. */
const untilHtml = (view, waits) => (Number.isSafeInteger(waits.pause?.until) ? html`${clockHtml(waits.pause.until, view.now)} at most` : `${SHARED_LOCK_WAIT_MS / 60_000} minutes at most`);
/** The running job that holds a lock, from the snapshot, or null where none of that id was read. */
const holderRow = (view, lock) => list(view.data?.snapshot?.active).find((row) => row?.jobId === lock.holder?.jobId) ?? null;
const waitingRow = (view, jobId) => list(view.data?.snapshot?.waiting?.rows ?? view.data?.waiting?.rows).find((row) => row?.jobId === jobId) ?? null;
/** The lock drawn in full: the one the address names, else the first with a line, else the first held. */
export function lockShown(view) {
  const locks = list(locksOf(view)?.locks);
  const asked = view.query?.lock;
  if (typeof asked === "string") return locks.find((l) => l.name === asked) ?? null;
  return locks.find((l) => l.line.length > 0) ?? locks.find((l) => l.holder) ?? null;
}

/** Which locks a read says nothing of, in a sentence, or null for none: what was not read is never "no job". */
const notReadOf = (view, unread, lead) => {
  const names = list(locksOf(view)?.locks).filter(unread).map((l) => l.name);
  return names.length === 0 ? null : `${lead} ${names.join(", ")} could not be read.`;
};

/** p-wlk-list: each lock, the automations naming it, its state and holder, and how many wait. */
export function locksList(view) {
  const read = locksOf(view);
  const missing = unreadBody(view);
  const rows = list(read?.locks).map((lock) => {
    const state = stateOf(view, lock);
    const active = holderRow(view, lock);
    const parts = [
      ...(lock.holder ? [html`held by ${runLink(lock.holder.jobId)}${active === null ? null : html` ${taskOf(view, active)}`}`, html`on ${linkHost(lock.holder.host)}`] : state === "free" ? ["free"] : []),
      ...(active?.startedAt && Number.isFinite(view.now) ? [ageText(view.now - active.startedAt)] : []),
    ];
    const waits = askingHolder(view, lock, state);
    const now = html`${parts.map((p, i) => html`${i > 0 ? ", " : null}${p}`)}${Object.hasOwn(NOW_WORDS, state) ? html`${parts.length > 0 ? html`<br>` : null}<span class="tinted tone-attention">${ui.icon("attention", { size: "sm" })} ${NOW_WORDS[state]}</span>` : null}${waits === null ? null : html`<br>${askMark(view)} waits for ${answerWords(view)}, ${Number.isSafeInteger(waits.pause?.until) ? "until " : "for "}${untilHtml(view, waits)}`}`;
    return { id: `lock-${lock.name}`, cells: [ref(html`<span class="code">${lock.name}</span>`, lock.name), html`${lock.triggers.map((t, i) => html`${i > 0 ? ", " : null}${triggerLink(view, t)}`)}`, said(now), lock.waiting === null ? html`<span class="nr">not read</span>` : String(lock.waiting), ui.btn({ kind: ["ghost", "sm"], label: html`Open<span class="sr"> ${lock.name}</span>`, href: `${hrefOf("locks", { lock: lock.name })}#p-wlk-line` })] };
  });
  const body = missing ?? html`${read.unreachable === true ? ui.banner({ status: "attention", sm: true, title: "Valkey did not answer", body: "Who holds each lock is not known. A job that names a lock waits until Valkey answers; none starts on a guess." }) : null}${rows.length === 0 ? note(LOCKS_WORDS.none) : html`${tableOf("Locks", ["Lock", "Named by", "Now", { words: "Waiting", num: true }, { name: "Open it" }], rows)}${note(LOCKS_WORDS.about)}`}`;
  return wfCard({ title: "Locks", sub: missing === null ? String(rows.length) : null, body });
}

/** p-wlk-line: who waits for one lock, oldest first, how long, and when each gives up. */
export function locksLine(view) {
  const lock = lockShown(view);
  if (unreadBody(view) !== null) return wfCard({ title: "Who waits", body: note(LOCKS_WORDS.unread) });
  if (lock === null) return wfCard({ title: "Who waits", body: note(typeof view.query?.lock === "string" ? "No automation names that lock now." : outage(view) ? LOCKS_WORDS.noHolders : notReadOf(view, (l) => l.waiting === null, "Who waits for") ?? "No job waits for a lock.") });
  const now = Number.isFinite(view.now) ? view.now : null;
  const can = canAct(view);
  const rows = lock.line.map((w, i) => {
    const wait = waitingRow(view, w.jobId);
    // A job whose answer came stands here for the lock it gave back while it waited: at work, in no line of its queue, and it gives up
    // only as its sandbox closes.
    const working = wait === null ? list(view.data?.snapshot?.active).find((row) => row?.jobId === w.jobId) ?? null : null;
    const pause = working === null ? null : pausedJob(view, w.jobId)?.pause ?? null;
    const row = wait ?? working;
    // When it gives up, from its defer record (the waiting read); it is written as the job next asks.
    const until = wait?.why === "lock-busy" ? wait.giveUpAt : pause?.until ?? null;
    return [
      String(i + 1), ref(runLink(w.jobId), w.jobId), row === null ? html`<span class="muted">not read</span>` : ref(taskOf(view, row), taskName(view, row)),
      now !== null && Number.isSafeInteger(w.since) ? ageText(Math.max(0, now - w.since)) : "not known",
      Number.isSafeInteger(until) ? (now !== null && until > now ? html`<span title="${new Date(until).toISOString()}">in ${ageText(until - now)}</span>` : exactTimeHtml(until)) : html`<span class="muted">at its next ask</span>`,
      ...(can ? [wait !== null && cancellable(wait) ? jobAct(view, "cancel-queued", "Cancel", wait, { kind: "ghost", icon: "cancel" }) : null] : []),
    ];
  });
  const more = lock.waiting !== null && lock.waiting > lock.line.length ? note(`The first ${lock.line.length} of ${lock.waiting}.`) : null;
  return wfCard({
    title: `${lock.name}: who waits`,
    end: lock.holder ? ui.btn({ kind: ["ghost", "sm"], label: "Open the holder", href: hrefOf("run", { id: lock.holder.jobId }) }) : null,
    body: rows.length === 0 ? note(lock.waiting === null ? "Who waits for it could not be read." : LOCKS_WORDS.nobody) : html`${tableOf(`Jobs that wait for ${lock.name}`, [{ name: "Place" }, "Job", "Task", "Waiting", "Gives up", ...(can ? [{ name: "What you can do" }] : [])], rows)}${more}${note(LOCKS_WORDS.line)}`,
  });
}

/** Held now where the holder waits paused for an answer: its question and the way to it, since when, until when, and its line with Free it now. */
function askingCard(view, lock, who, { ask, pause }) {
  const now = Number.isFinite(view.now) ? view.now : null;
  const waits = { ask, pause };
  const href = questionHref(view, waits);
  const words = questionWords(view, waits) ?? "Open the question";
  const until = pause?.until;
  const line = pause === null ? null : pauseLineHtml(pause, { id: ask.question.id, now, you: operatorOf(view), acts: canAct(view), answered: typeof ask.answering === "string", held: view.data?.snapshot?.queue?.pausedState === true });
  return wfCard({
    title: `Held now, while its job waits for ${operatorOf(view) ? "you" : "an answer"}`, sub: lock.name,
    body: html`${props([
      ...who,
      [`Waits for ${answerWords(view)}`, href === null ? "to a question that was not read" : html`<a class="link" href="${href}">${words}</a>`],
      ...(Number.isSafeInteger(pause?.since) ? [["Asked", html`${clockHtml(pause.since, now)}${now === null ? null : `, ${ageText(Math.max(0, now - pause.since))} ago`}`]] : []),
      [Number.isSafeInteger(until) ? "Until" : "For", html`${untilHtml(view, waits)}${Number.isSafeInteger(until) && now !== null && until > now ? `, in ${ageText(until - now)}` : null}`],
    ])}${line}${note(pause === null ? LOCKS_WORDS.asksUnread : canAct(view) ? LOCKS_WORDS.asks : LOCKS_WORDS.asksViewer)}`,
  });
}

/** p-wlk-held: who holds the lock drawn in full, where, and until when. */
export function locksHeld(view) {
  const lock = unreadBody(view) === null ? lockShown(view) : null;
  if (lock === null) return wfCard({ title: "Held now", body: note(unreadBody(view) !== null ? LOCKS_WORDS.unread : outage(view) ? LOCKS_WORDS.noHolders : notReadOf(view, (l) => l.claimUnread === true, "Who holds") ?? "No job holds a lock.") });
  const state = stateOf(view, lock);
  if (!lock.holder) return wfCard({ title: "Held now", sub: lock.name, body: note(state === "free" ? "Nothing holds it. The next job that names it starts." : `${NOW_WORDS[state].charAt(0).toUpperCase()}${NOW_WORDS[state].slice(1)}.`) });
  const active = holderRow(view, lock);
  const left = lock.claimLeftMs === null ? "" : `, ${ageText(lock.claimLeftMs)} left now`;
  const who = [
    ["By", active === null ? runLink(lock.holder.jobId) : spaced([runLink(lock.holder.jobId), taskOf(view, active)])],
    ["On", html`${linkHost(lock.holder.host)}${active?.startedAt ? html`, since ${clockHtml(active.startedAt)}` : null}`],
  ];
  const waits = askingHolder(view, lock, state);
  if (waits !== null) return askingCard(view, lock, who, waits);
  return wfCard({
    title: "Held now", sub: lock.name,
    body: html`${props([
      ...who,
      ["Covers", "the whole job, until its container is gone"],
      ["Claim", `renewed every 5 minutes; lapses 35 minutes after its last renewal${left}`],
    ])}${Object.hasOwn(NOW_WORDS, state) ? note(`Now: ${NOW_WORDS[state]}.`) : null}${note(canAct(view) ? LOCKS_WORDS.freeNow : LOCKS_WORDS.viewer)}`,
  });
}

/** p-wlk-how: how a lock is set, the wait limit, and what a lock does not cover yet. */
export function locksHow() {
  return wfCard({
    title: "How a lock is set",
    body: html`${props([
      ["On an automation", "One at a time with: up to 4 lock names, set in its form"],
      ["Gives up after", html`<span class="code">PI_LOCK_WAIT_MAX_MS</span> on its machine, 2h unless set: <a class="link" href="${hrefOf("connections")}">Settings, Connections</a>`],
      ["Not covered", "a job chained after a run, a fork and a watch rule's job take no lock, and there is no shared mode"],
    ])}<pre class="sk-yaml" aria-label="What the form writes" tabindex="0"><code>triggers.json, the automation
<span class="ae-add">+ "locks": ["staging-stack"]</span>
</code></pre>`,
  });
}

/** p-wlk-states: every state a lock can be in, and what clears it. */
export function locksStates(view) {
  const fix = ui.mark("fix");
  return wfCard({
    title: LOCKS_WORDS.states,
    body: html`<div class="stts">${[
      tile("Free", "Nothing holds it. The next job that names it starts, the oldest that waits first."),
      tile("Held", "One job holds it, renewed every 5 minutes; the others wait oldest first."),
      tile("Its machine stopped", "The holder's machine stopped beating. Start its worker: it stops the old container and gives the lock back. Else the claim lapses 35 minutes after its last renewal.", fix),
      tile("Container not confirmed gone", "A stop did not take, so the lock stays held until the machine confirms the container is gone: it may still deploy. Look at that machine.", fix),
      tile("Gave up waiting", "The job waited as long as its machine allows and ended: lock-wait-expired. Nothing was spent. Run it again once the lock is free.", fix),
      tile("Holder not known", "Valkey could not be read, so jobs that name a lock wait rather than risk two at once.", fix),
      tile("An older worker", "A worker below the triggers file's version holds every job until it is upgraded."),
      tile("A claim no worker wrote", "Its value is not one a worker writes, so no job can take the lock until it lapses. Run doctor on the machine; delete the key once you know no job of this lock runs.", fix),
      tile(`Held while its job waits for ${operatorOf(view) ? "you" : "an answer"}`, `A run that waits for an answer keeps a lock on something shared, for ${SHARED_LOCK_WAIT_MS / 60_000} minutes at most over all its questions. Then its sandbox closes and the lock is free.`, askMark(view)),
      tile("Given back while its job waits", "A lock that only makes jobs take turns is free while its job waits for an answer. That job takes it again before it goes on, and stands in this line for it."),
    ]}</div>`,
  });
}
