/**
 * The line under a question (issue #1567, `DES-QUESTION-PAUSE`, the WorkQuestionsCalm card's `p-wqc-place`): where the sandbox that asked is
 * while its question waits, for how long pi keeps its place, and what an answer does. The worker that holds the sandbox says it
 * (`question-pause-store.mjs`), in closed words and times, so every role reads the same line; Keep a day longer and Free it now are an
 * operator's. A question no worker says anything of has none: its run ended, as every run did before.
 *
 * Issue #1360: the same line, in the same words, on the page of the run that waits and in Sandboxes' list of every one that does.
 */
import { PAUSE_ASKS_MAX, PAUSE_TOTAL_MAX_MS, SHARED_LOCK_WAIT_MS } from "@edgehero/pi-dispatch/question-pause";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { ageText, canAct, plural } from "./panels/common.mjs";

/** The line's fixed words, for the ledger and the tests. */
export const PAUSE_WORDS = Object.freeze({
  keep: "Keep a day longer",
  free: "Free it now",
  paused: "Its sandbox is paused: no CPU, no job slot, no model cost.",
  turn: "Another job has its turn, so that one goes first. pi wakes when it is its turn again.",
  fleet: "Every job is held: somebody paused pi-dispatch. pi wakes when it is resumed.",
  restart: "Its worker is about to restart, which closes the sandbox. The answer then starts a new run.",
  asleep: "Another job needed the memory, so the sandbox sleeps on disk. pi wakes with the same files and conversation.",
  keys: "A paused container runs nothing, so nothing can use the keys in it. They do stay there while it waits.",
  sent: "The answer was sent, and its worker has not taken it yet. pi wakes when it does.",
  ending: "Nobody answers it any more, so its sandbox closes in a moment.",
  unread: "Whether its sandbox waits for an answer could not be read. The next refresh tries again.",
});

/** Why a sandbox closed, or why a question's run never waited in one, by the worker's own word for it. */
export const PAUSE_WHY_WORDS = Object.freeze({
  time: "",
  freed: "A person freed it.",
  stopped: "Its run was cancelled, or its worker stopped or restarted. Either closes a paused sandbox.",
  memory: "A job needed the memory it held.",
  disk: "The disk of its machine is all but full.",
  changed: "Its automation was changed, turned off or taken away while it waited.",
  asks: `pi answered ${PAUSE_ASKS_MAX} questions back in it, the most one sandbox takes.`,
  budget: "What it needed to go on is over a budget now, or it has no limit a council may let it go on under.",
  credential: "A sign-in it used ended while it waited, or could not be renewed.",
  settings: "The budgets it started under were changed while it waited.",
  failed: "It could not go on.",
  ended: "Its container ended by itself.",
  venue: "Its place to run cannot pause a sandbox.",
  image: "Its job image is from before pi-dispatch could pause one.",
  host: "Its worker counts no memory for its jobs, so it could not be sure of room to go on in.",
  copy: "Its place to run copies files in and out, so an answer could not reach it.",
  "other-calls": "pi asked while it did something else, so it could not wait there.",
  "calls-in-flight": "pi asked while a model still answered, so it could not wait there.",
  unmetered: "What it had used could not be counted, so it could not wait there.",
  "file-unwritten": "The question could not be handed over from inside its sandbox.",
  "answer-unwritten": "The answer could not be handed to it.",
  "no-folder": "There was no folder to hand it an answer in.",
});

/** The wait under request `p` as a page's data holds it (`questionPauses`), null for none: a question asked again is another wait, and the one before says nothing of it. */
export function pauseAt(p, view) {
  const pause = view.data?.questionPauses?.byQuestion?.[p.question?.id] ?? null;
  return pause === null || (Number.isSafeInteger(p.question?.generation) && pause.generation !== p.question.generation) ? null : pause;
}

/** Whether the sandbox that asked `p` still waits, so that its answer goes to it. */
export const waitsPaused = (p, view) => pauseAt(p, view)?.live === true;

/** What has to be over on its task before question `p` can be answered (issue #1571, approval-first.mjs), or null: not where its sandbox still waits for the answer. */
export const comesFirst = (p, view) => (p?.first === undefined || p.reason === "awaiting-approval" || waitsPaused(p, view) ? null : p.first);

/**
 * The wait of the run a page is of (issue #1360), from that page's data, `{ pause, own }`, or null for none: `questionPauses.of` is the
 * page's run and `byRun` what the worker says of it. `own` is false where a recovery of it waits, whose own page this is not. A run
 * whose job ended waits for nothing, whatever a word of up to a minute ago says.
 */
export function runPauseOf(data) {
  const of = data?.questionPauses?.of;
  const pause = typeof of === "string" ? data.questionPauses.byRun?.[of] ?? null : null;
  if (pause === null || pause.live !== true) return null;
  const record = data.run?.record ?? null, job = data.chat?.jobState ?? null;
  if (record === null ? !["completed", "failed"].includes(job) : job === "active") return { pause, own: true };
  return record?.reason === "recovery-enqueued" ? { pause, own: false } : null;
}

/** Whether a question of `state` was closed with no answer (withdrawn, closed, too old, or another took its place), which its worker sees within a second. */
export const askEnded = (state) => typeof state === "string" && !["open", "answered", "claimed"].includes(state);

/**
 * How a live wait stands, one word for the line, the page's title and its badge: the worker's own state, but `line` for one that holds
 * for no other job, `sent` for an answer its worker has not looked at, `ending` for a question closed with none, and `waking` once pi
 * goes on. `answered`, `held` and `ended` as `pauseLineHtml`'s.
 */
export function pauseStandsAs(pause, { answered = false, held = false, ended = false } = {}) {
  if (ended && pause.live === true && pause.state !== "waking") return "ending";
  if (pause.state === "paused" && answered) return held ? "line" : "sent";
  return pause.state === "turn" && (pause.hold === "fleet" || pause.hold === "restart") ? "line" : pause.state;
}

/** What is left of a wait, as the card says it: "12 minutes", "19h", "23h 34m". */
const leftText = (ms) => (ms < 60_000 ? "less than a minute" : ms < 3_600_000 ? plural(Math.floor(ms / 60_000), "minute") : ageText(ms).replace(/ 0[mh]$/, ""));

/** Whether the sandbox that waits for question `id` can be closed now, its question left open: the states whose line has Free it now. */
export const pauseFreeable = (pause, { answered = false, held = false, ended = false } = {}) => pause !== null && pause !== undefined && !(answered && pause.state === "waking") && !["ending", "sent"].includes(pauseStandsAs(pause, { answered, held, ended })) && ["paused", "turn", "asleep", "lock"].includes(pause.state);
/** Free it now, or Keep it, for the sandbox that waits for question `id`. */
export const pauseAct = (pause, id, action, label, kind = ["sm"]) => ui.actForm({ action, hidden: [["questionId", id], ["generation", pause.generation, "int"]], label, kind });

/** The same as one bar on its request (issue #1719), where the page's own words say already how it stands. */
const barLine = (tag, tone, title, text, act = null) => html`<div class="pk">${ui.icon("pause", { size: "sm" })}<span><b>${title}.</b> ${text}</span>${act}</div>`;
const rowLine = (tag, tone, title, text, act = null) => html`<ul class="wq-lines"><li><span class="wq-pill tone-${tone}">${tag}</span><span><b>${title}</b><small>${text}</small></span>${act}</li></ul>`;

/**
 * The line for `pause` (`pauseViewOf`'s) of question `id`: null for none, and for one that says nothing new. `several` whether more than
 * one question was asked, `you` whether the reader may answer (else it speaks of whoever does), `acts` whether its buttons are drawn,
 * `working` that the run that waited is running, the one place where what became of an answered wait is said, `answered` that an
 * answer is in line for it already, and `held` that pi-dispatch is paused, so that no worker takes that answer before it is resumed.
 * `bar` draws it as a bar of its own under a set of questions. `alone` where nothing else says that an answer was sent: the line then does. `ended` that the question was closed with no answer (`askEnded`).
 */
export function pauseLineHtml(pause, { id = null, now, several = false, you = true, acts = false, working = false, answered = false, held = false, alone = false, ended = false, bar = false } = {}) {
  if (pause === null || pause === undefined) return null;
  const line = bar ? barLine : rowLine;
  const s = several ? "s" : "";
  const answer = you ? "Your answer" : "An answer";
  const place = `pi keeps its place for ${Number.isSafeInteger(pause.until) ? leftText(pause.until - now) : "a while"}`;
  // Nothing moves its time any more. (One that holds something shared says its own.)
  const last = pause.keep === true || pause.state === "lock" ? "" : ` That is ${PAUSE_TOTAL_MAX_MS / 3_600_000} hours in all, the longest a sandbox may wait. After that ${you ? "your" : "an"} answer starts a new run.`;
  const act = (action, label) => pauseAct(pause, id, action, label);
  const both = acts && id !== null ? html`<span data-slot-here>${pause.keep === true ? act("question-keep", PAUSE_WORDS.keep) : null}${act("question-free", PAUSE_WORDS.free)}</span>` : null;
  if (working || (answered && pause.state === "waking")) {
    if (pause.state !== "waking" && pause.state !== "woken") return null;
    const moved = Number.isSafeInteger(pause.moved) && pause.moved > 0 ? `The default branch got ${plural(pause.moved, "commit")} while it waited. pi reads ${pause.moved === 1 ? "that" : "those"} first.` : "In the same conversation, from where it stopped.";
    return line("Working", "running", `pi goes on with ${you ? "your answer" : "the answer"}${s}`, moved);
  }
  if (pauseStandsAs(pause, { ended }) === "ending") return line("Closing", "idle", "Its question is closed", PAUSE_WORDS.ending);
  // Sent, and its worker has not looked yet: what it does next is said where the answer stands.
  if (pauseStandsAs(pause, { answered, held }) === "sent") return alone ? line("Answered", "idle", `pi goes on with ${you ? "your answer" : "the answer"}${s}`, PAUSE_WORDS.sent) : null;
  // It waits for no other job: nothing starts while the fleet is paused, and nothing goes on in a worker about to restart.
  const hold = pause.state === "paused" ? (answered && held ? "fleet" : null) : pause.state === "turn" ? pause.hold : null;
  if (hold === "fleet" || hold === "restart") return line("In line", "parked", place, `${PAUSE_WORDS[hold]}${last}`, both);
  if (pause.state === "paused") return line("Paused", "parked", place, `${PAUSE_WORDS.paused} It wakes when ${you ? "you send" : "it is answered"}.${last}`, both);
  if (pause.state === "turn") return line("Gave its turn", "parked", place, `${PAUSE_WORDS.turn}${last}`, both);
  if (pause.state === "asleep") return line("Asleep", "idle", place, `${PAUSE_WORDS.asleep}${last}`, both);
  if (pause.state === "lock") {
    const { name = "something shared", waiting = 0 } = pause.lock ?? {};
    const queue = waiting > 0 ? `, and ${plural(waiting, "job")} ${waiting === 1 ? "waits" : "wait"} for it` : "";
    return line("Holds a lock", "refused", place, `It holds ${name}${queue}. After ${SHARED_LOCK_WAIT_MS / 60_000} minutes the sandbox closes and the lock is free. ${answer} then starts a new run.`, both);
  }
  if (pause.state !== "closed" && pause.state !== "none") return null;
  const why = pause.why === "lock" ? `It held something shared for ${SHARED_LOCK_WAIT_MS / 60_000} minutes, the longest a waiting sandbox may.` : PAUSE_WHY_WORDS[pause.why] ?? null;
  const starts = `${answer} starts a new run on the same branch, with every earlier answer.`;
  if (pause.state === "none") return why === null ? null : line("Not paused", "idle", "Its run ended as it asked", `${why} ${starts}`);
  const title = several ? `${you ? "Your" : "Its"} questions stay open` : `${you ? "Your" : "Its"} question stays open`;
  return line(pause.why === "time" ? "Time is over" : "Closed", "attention", title, `The sandbox is closed. ${why ? `${why} ` : ""}${starts}`);
}

/**
 * The line for `pause` with, under it, what holds the keys while it waits: what a task's page, its run's page and Sandboxes draw. `view`
 * is the reader's (its role, its clock, whether it acts), and `over` the rest of `pauseLineHtml`'s, `held` first of all: the page's own read.
 */
export function pauseHtml(pause, view, over = {}) {
  const line = pauseLineHtml(pause, { now: view.now, you: view.role === "operator", acts: canAct(view), ...over });
  return line === null ? null : html`${line}${pause.live && !["asleep", "waking"].includes(pause.state) ? html`<p class="wf-sys__l">${PAUSE_WORDS.keys}</p>` : null}`;
}
