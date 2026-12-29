/**
 * A job whose sandbox waits paused for an answer, as Fleet's pages say it (issue #1361 over #1567, `DES-QUESTION-PAUSE`, the WorkJobsCalm
 * and WorkLocksCalm cards). A queue counts such a job as active, and it is no running one: it gave its slot back, keeps its memory until
 * another job needs it, and keeps a lock on something shared for a quarter of an hour at most.
 *
 * TWO WORDS SAY SO, both the worker's. The question's own (`question-pause-store.mjs`, read by `pausesRead`) says since when, until
 * when and which lock; the machine's row (`w` beside the job, `INT-HOST-REGISTRY-CONTRACT`) says the memory it keeps, and says that
 * it waits where the question's word was not read. Closed words, times and numbers, for a viewer too. What the question asks is an
 * operator's, whose load alone reads it (`pausedAsks`).
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { pauseAt } from "../pause-part.mjs";
import { clockHtml } from "./common.mjs";
import { operatorOf } from "./fleet-parts.mjs";
import { askHref } from "./overview.mjs";

const list = (x) => (Array.isArray(x) ? x : []);
/** The run a job works for: its own id, or for a recovery (`.r1`) the run it goes on with, which is what a question names. */
const runOf = (jobId) => String(jobId ?? "").replace(/\.r[1-9][0-9]{0,5}$/, "");
/** The open question the run of `jobId` asked, off the snapshot's parked rows, or null. */
const askOf = (snapshot, jobId) => list(snapshot?.parked).find((p) => p?.question?.mode === "fresh" && typeof p.jobId === "string" && p.jobId === runOf(jobId)) ?? null;
const rowOf = (snapshot, jobId) => list(snapshot?.hostBudgets).flatMap((h) => list(h?.jobs)).find((j) => j?.id === jobId) ?? null;

/** The questions of the jobs at work now, for the one read of what their sandboxes say (`pages.mjs`). */
export const activeAsks = (snapshot) => [...new Map(list(snapshot?.active).map((row) => askOf(snapshot, row?.jobId)).filter((p) => p !== null).map((p) => [p.question.id, p])).values()];

/**
 * The wait of the active job `jobId`, or null where it does not wait: `{ ask, pause, memMiB, asleep }`. `ask` its question's row and
 * `pause` its worker's word (`pauseViewOf`'s), each null where it was not read; `memMiB` what it keeps, null where that is not known.
 */
export function pausedJob(view, jobId) {
  const s = view.data?.snapshot;
  const row = rowOf(s, jobId);
  const ask = askOf(s, jobId);
  const pause = ask === null ? null : pauseAt(ask, view);
  // Its own word goes before the machine's, which is as old as its last beat. One that wakes is running again.
  if (pause === null ? row?.w !== true : !(pause.live === true && pause.state !== "waking")) return null;
  const memMiB = Number.isSafeInteger(row?.m) && row.m > 0 ? row.m : null;
  return { ask, pause, memMiB, asleep: pause?.state === "asleep" || (row?.w === true && memMiB === null) };
}

/** What a paused job waits for, by its reader: the operator is who answers. */
export const answerWords = (view) => (operatorOf(view) ? "your answer" : "an answer");
/** The way to the question of `waits`, or null where its row was not read. */
export const questionHref = (view, waits) => (waits.ask === null ? null : askHref(view, waits.ask));
/** What it asks, an operator's, cut to a line; null for every other reader and where it was not read. */
export function questionWords(view, waits) {
  const words = operatorOf(view) ? view.data?.pausedAsks : null;
  const id = waits.ask?.question?.id;
  return words && typeof id === "string" && Object.hasOwn(words, id) && typeof words[id] === "string" ? words[id] : null;
}
const gib = (memMiB) => (memMiB % 1024 === 0 ? `${memMiB / 1024} GiB` : `${memMiB} MiB`);
/** What a paused job holds, in words: its memory or that it sleeps, and the lock its worker names, with until when, or that nobody read it. */
export function keepsHtml(view, waits) {
  if (waits.asleep) return html`nothing: it sleeps on disk, so its memory is free for other jobs`;
  const lock = waits.pause?.lock ?? null;
  const memory = waits.memMiB === null ? "its memory" : `${gib(waits.memMiB)} of memory`;
  return html`no slot; ${memory}${waits.pause === null ? "; whether it keeps a lock is not known" : lock === null ? null : html`, and the lock <span class="code">${lock.name}</span>${Number.isSafeInteger(waits.pause.until) ? html` until ${clockHtml(waits.pause.until, view.now)}` : null}`}`;
}
/** The mark of a job that waits for a person, in the slot of its row. */
export const askMark = (view) => ui.mark("ask", { you: operatorOf(view) });
