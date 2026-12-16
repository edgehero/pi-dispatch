/**
 * Issue #1394: the Locks page of Fleet (`/fleet/locks`), today's page of the WorkLocks card (#1352 draws it in the one
 * layout later): each named lock the triggers file names (`run.locks`), the triggers that name it, who holds it, who waits
 * oldest first, how a lock is set, and every state a lock can be in. Read from `readLocks` (`INT-NAMED-LOCK-KEYS`) and the
 * fleet snapshot (the live hosts, the running jobs, the waiting rows). Reads only: a waiting job is cancelled on its run
 * page, and a lock is set on a trigger's page.
 */
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { ageText, timeHtml, triggerNameAt, exactTimeHtml } from "./common.mjs";
import { fleetSectionTabs } from "./section-tabs.mjs";

/** The page's lock read, or null where it was not read. */
const locksOf = (view) => (view.data?.locks && typeof view.data.locks === "object" ? view.data.locks : null);
const runLink = (id) => html`<a class="link code" href="${`/run?id=${encodeURIComponent(id)}`}">${id}</a>`;
const triggerLink = (view, t) => html`<a class="link" href="${hrefOf("trigger", { index: t.index })}">${triggerNameAt(view, t.index, `row ${t.index + 1}`)}</a> (${t.type ?? "trigger"})`;
/** The hosts with a live row, or null where the registry was not read (a single host publishes none either). */
function liveHosts(view) {
  const rows = view.data?.snapshot?.hostBudgets;
  return Array.isArray(rows) && rows.length > 0 ? rows.map((h) => h?.name).filter((n) => typeof n === "string") : null;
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
 * A lock's state, in the States card's words: `free`, `held`, `host-stopped` (its holder's host publishes no live row),
 * `kept` (its holder's container was not confirmed gone: its host's budget lists the job as an orphan), `odd` (a claim no
 * worker writes), or `unknown` (Valkey did not answer).
 */
export function lockState(lock, { live = null, orphans = new Set(), unreachable = false } = {}) {
  if (unreachable) return "unknown";
  if (lock.holderOdd) return "odd";
  if (!lock.holder) return "free";
  if (live !== null && !live.includes(lock.holder.host)) return "host-stopped";
  if (orphans.has(`${lock.holder.host}#${lock.holder.jobId}`)) return "kept";
  return "held";
}
const STATE_WORDS = Object.freeze({
  free: { status: "ok", word: "free" },
  held: { status: "running", word: "held" },
  "host-stopped": { status: "attention", word: "its host stopped" },
  kept: { status: "attention", word: "kept: container not confirmed gone" },
  odd: { status: "attention", word: "a claim no worker wrote" },
  unknown: { status: "idle", word: "holder not known" },
});
const stateBadge = (state) => ui.badge(STATE_WORDS[state].status, STATE_WORDS[state].word);

/** What a page says where nothing could be read, or null where it has a read to draw. */
function unreadBody(view) {
  const read = locksOf(view);
  if (read === null) return html`<p class="note">The locks were not read for this page.</p>`;
  if (read.unread) return ui.banner({ status: "attention", title: "The triggers file could not be read", body: "Which locks exist is not known. Doctor on the console's host names what to fix." });
  return null;
}

export const locksTabs = fleetSectionTabs;

/** p-wlk-list: each lock, the triggers naming it, its state and holder, and how many wait. */
export function locksList(view) {
  const read = locksOf(view);
  const missing = unreadBody(view);
  const unreachable = read?.unreachable === true;
  const live = liveHosts(view);
  const orphans = orphanJobs(view);
  const rows = (read?.locks ?? []).map((lock) => {
    const state = lockState(lock, { live, orphans, unreachable });
    const holder = lock.holder ? html`${runLink(lock.holder.jobId)} on ${lock.holder.host}${lock.claimLeftMs !== null ? html`<span class="muted">, claim ${ageText(lock.claimLeftMs)} left</span>` : null}` : html`<span class="muted">none</span>`;
    return { id: `lock-${lock.name}`, cells: [html`<span class="code">${lock.name}</span>`, { html: html`${lock.triggers.map((t, i) => html`${i ? ", " : null}${triggerLink(view, t)}`)}`, wide: true }, stateBadge(state), { html: holder, wide: true }, lock.waiting === null ? "not known" : String(lock.waiting)] };
  });
  const body = missing ?? html`${unreachable ? ui.banner({ status: "attention", title: "Valkey did not answer", body: "Who holds each lock is not known. A job that names a lock waits until Valkey answers; none starts on a guess." }) : null}${ui.tbl({ label: "Named locks", stack: true, heads: [{ label: "Lock", l: "" }, "Named by", { label: "State", l: "" }, "Held by", { label: "Waiting", num: true }], rows, empty: "No trigger names a lock. One at a time with, on a trigger's page, makes the jobs of every trigger that names the same lock run one at a time." })}`;
  return ui.card({ title: "Locks", sub: "every lock the triggers file names", flush: !missing && rows.length > 0, body });
}

/** p-wlk-line: who waits for each lock, oldest first, how long, and when each gives up. */
export function locksLine(view) {
  const read = locksOf(view);
  const missing = unreadBody(view);
  const now = Number.isFinite(view.now) ? view.now : null;
  // When each waiting job gives up, from its defer record (the waiting read), by its id.
  const giveUp = new Map((view.data?.snapshot?.waiting?.rows ?? view.data?.waiting?.rows ?? []).filter((r) => r?.why === "lock-busy" && typeof r.jobId === "string").map((r) => [r.jobId, r.giveUpAt ?? null]));
  const rows = [];
  for (const lock of read?.locks ?? []) {
    if (lock.line.length === 0) continue;
    rows.push({ group: html`<span class="code">${lock.name}</span>${lock.waiting > lock.line.length ? html`<span class="muted">, the first ${String(lock.line.length)} of ${String(lock.waiting)}</span>` : null}` });
    lock.line.forEach((w, i) => {
      const waited = now !== null && Number.isSafeInteger(w.since) ? ageText(Math.max(0, now - w.since)) : "not known";
      const until = giveUp.get(w.jobId);
      rows.push([String(i + 1), runLink(w.jobId), w.madeAt !== null ? timeHtml(w.madeAt) : "not known", waited, Number.isSafeInteger(until) ? exactTimeHtml(until) : html`<span class="muted">at its next ask</span>`]);
    });
  }
  const body = missing ?? ui.tbl({ label: "Jobs waiting for a lock", stack: true, heads: [{ label: "Place", num: true }, "Run", "Made", "Waiting", "Gives up"], rows, empty: "No job waits for a lock. A waiting job holds no project slot; cancel one on its run page." });
  return ui.card({ title: "Who waits", sub: "oldest first, by when each job was made", flush: !missing && rows.length > 0, body });
}

/** p-wlk-how: how a lock is set, the wait limit, and what a lock does not cover yet. */
export function locksHow() {
  return ui.card({
    title: "How a lock is set",
    body: html`<ul class="plain">
<li>On a trigger's page, <b>One at a time with</b> names up to four locks (<span class="code">run.locks</span>, a to z, 0 to 9 and hyphen). Every job of every trigger that names the same lock runs one at a time, in any repository and on any host.</li>
<li>A job holds its locks from its start until its container is gone, and waits for them holding nothing else. The oldest job goes first; a retry keeps its age.</li>
<li>A job gives up after <span class="code">PI_LOCK_WAIT_MAX_MS</span>, two hours unless set, per host: <a class="link" href="/settings/connections">Settings, Connections</a>, the host's environment.</li>
<li>Not yet: a job chained after a run, a fork and a watch rule's job take no lock, and there is no shared mode for end-to-end runs of one deployed commit.</li>
</ul>`,
  });
}

/** p-wlk-states: every state a lock can be in, and what to do about it. */
export function locksStates() {
  const rows = [
    [stateBadge("free"), "No job holds it. The oldest waiting job takes it at its next ask, within 20 seconds.", "Nothing."],
    [stateBadge("held"), "A running job holds it until its container is gone, renewed every 5 minutes.", "Wait, or cancel the job on its run page."],
    [stateBadge("host-stopped"), "Its holder's host publishes no live row: its worker stopped.", "Start that host's worker: its reaper stops the old containers, then it gives the lock back. Else the claim lapses 35 minutes after its last renewal."],
    [stateBadge("kept"), "Its job ended, but its container could not be confirmed stopped, so it keeps the lock until the runtime says it is gone.", "Look at the host: a container that still runs may still deploy."],
    [stateBadge("odd"), "The claim holds a value no worker writes, so no job can take the lock until it lapses.", "Run doctor; delete the key once you know no job of this lock runs."],
    [stateBadge("unknown"), "Valkey did not answer: a job that names a lock waits until it does.", "Make Valkey reachable from the workers."],
    [ui.badge("attention", "gave up"), "A job waited longer than its host's wait limit and ended lock-wait-expired, nothing spent; its item's comment names the lock and the job that held it.", "Run it again once the lock is free, or raise the wait limit."],
    [ui.badge("attention", "an older worker"), "A worker from before named locks holds every job of a triggers file that names a lock.", "Upgrade every host's worker, receiver and console."],
  ];
  // On a phone each state stacks: its badge, then what it means and what to do across the width (residents' Every state).
  const stacked = rows.map(([badge, means, todo]) => [badge, { html: means, wide: true }, { html: todo, wide: true }]);
  return ui.card({ title: "Every state", flush: true, body: ui.tbl({ label: "Lock states", stack: true, heads: [{ label: "State", l: "" }, { label: "What it means", l: "" }, "What to do"], rows: stacked }) });
}
