/**
 * The Needs you item (issue #1356, the WorkNeedsYou card): one thing that needs a person, drawn the same way wherever it
 * is shown, in three sizes: a row of a card (Home's Needs you, `row`), a card in a lane (the Tasks board, `card`, #1357) and
 * in full (its task, `full`, #1357). The panel that lists them builds each item's facts (`panels/overview.mjs`, where
 * the snapshot's helpers live); this module only orders them, draws them and holds their words, so Home, the board and a
 * task cannot drift apart.
 *
 * An item is `{ kind, ref, refTitle, refHref, refOut, project, prio, at, since, title, lead, quote, by, unread, why, todo,
 * suggest, blocks, more, checked, answer, acts, after, readOnly }`: `kind` one of `NEED_KINDS`' keys; `at` the epoch ms
 * it began waiting (null when not known, which sorts it last), `since` the verb its hover time takes where the kind's own
 * does not fit; `prio` the request's priority word (#1238) or null; `lead` the text it says first, `quote` whether that
 * text is the agent's own (drawn quoted, with `by` under it); `unread` a sentence where the agent's words could not be
 * read; `more` the request's own fields an operator reads folded (`{ summary?, details?, links?, effects?, change?, run?, held? }`,
 * a detail's `images` as `requestDetailsOf` makes them and its `table` as `withTableLinks` does, `run` the run that kept their files or `maker` the always-on automation that made them, `held` how many were held back
 * that no detail lists, `heldUnnamedOf`),
 * `checked` pi-dispatch's own facts beside them (`[[term, value]]`); `answer` the answer row (`kit.needAnswerForms`'
 * arguments) and `acts` any other controls, already drawn; `readOnly` that this console takes no answer; `answered` that a person gave one, so
 * no mark says that it waits for one. A card in a lane
 * (issue #1357) is narrower, so it has short forms of its own: `suggestShort` and `blocksShort` without their reasons,
 * `unsuggested` that pi was asked for a suggestion and gave none, `todoOf` a To do's `{ question, words, act, href }` (issue #1470,
 * `todo-part.mjs`), `waitsTurn` true where something on its task has to be over before it can be answered (issue #1571), `answerHref` where its one Answer leads, `titleHref`
 * the task its title opens and `meta` the numbers under it. In full on its task, `ways` is every way to answer it, already
 * drawn (`panels/request.mjs` `requestWays`), `gate` and `spent` two more of its facts, and `counts` how many of each part
 * pi sent, which is what a viewer reads of them; `folds` are the accordion's parts the page itself adds (`foldHtml`),
 * `council` in the card's place for the votes and `after` at its end. `detail` is a smaller line under what it says first, in a lane and in full.
 *
 * WHAT A ROLE SEES (REQ-CONSOLE-SECURITY (l), the design README's viewer rule). An operator reads a request's words, each
 * escaped as every value here is. A viewer, an agent's page and a log get an item's kind, project, reference, priority
 * and how long it has waited, and for what pi-dispatch raises itself its fixed words: never a request's text, title,
 * suggestion, blocks' reasons or choices. The panel builds a viewer's items without them; `needItemHtml` draws a
 * request a viewer reads with `NEED_VIEWER_TEXT` alone, whatever it is handed.
 */
import { ARTIFACT_IMAGE_TYPES, artifactSizeText, askPicturesIdOf } from "@edgehero/pi-dispatch/artifacts-record";
import { artifactFileHref } from "../artifact-links.mjs";
import { councilHas } from "../council-view.mjs";
import { isTodo, todoHeld, todoPriority } from "@edgehero/pi-dispatch/question-todo";
import { requestDetailsOf as everyDetailOf } from "@edgehero/pi-dispatch/request-contract";
import { isProtectedChange } from "../protected-change-view.mjs";
import { waitingSinceOf } from "../work-view.mjs";
import { html, linesOf, quotedLinesOf } from "./html.mjs";
import * as ui from "./kit.mjs";
import { RESIDENT_WORDS_WHOLE, residentWordsWhole, timeHtml } from "./panels/common.mjs";
import { requestTableHtml } from "./request-table.mjs";
import { todoAfterText, todoBackText, todoBriefHtml, todoFacts, todoForOne, todoHoldNoteHtml, todoLinks, todoReady, todoReadyText, todoReturnedHtml } from "./todo-part.mjs";

/** How many items Home's Needs you draws; past it the panel says how many of how many, and All on Tasks. */
export const NEEDS_YOU_HOME_MAX = 5;

/**
 * What a person does about it (issue #1573), in the order of the tabs: Decide, Do, or Approve a change. EVERY KIND IS EXACTLY ONE OF THE
 * THREE (`NEED_KINDS`' `of`, a test fails for one with none), and two are told by the request itself: a To do is done, not decided, and
 * a change to a protected file is approved under its lines (`needGroupOf`).
 */
export const NEED_GROUPS = Object.freeze({ decide: "Decide", do: "Do", change: "Approve a change" });

/**
 * Each kind: `of`, which of the three it is; its mark (the WorkShell card's status marks: `ask` a question, `decide` a decision, `fix` a problem to fix),
 * its word, and whether its words are a request's (the agent's, an operator's to read) or pi-dispatch's own.
 */
export const NEED_KINDS = Object.freeze({
  question: Object.freeze({ of: "decide", mark: "ask", word: "Question", request: true, since: "Asked" }),
  approval: Object.freeze({ of: "decide", mark: "decide", word: "Approval", request: true, since: "Asked" }),
  "resident-question": Object.freeze({ of: "decide", mark: "ask", word: "Always on asks", request: true, since: "Asked" }),
  failed: Object.freeze({ of: "do", mark: "fix", word: "Failed job", request: false, since: "Failed" }),
  doctor: Object.freeze({ of: "do", mark: "fix", word: "Doctor failing", request: false, since: "Checked" }),
  "subscription-sign-in": Object.freeze({ of: "do", mark: "fix", word: "Waits for you", request: false, since: "Waiting since" }),
  "subscription-used": Object.freeze({ of: "do", mark: "fix", word: "Used up", request: false, since: "Waiting since" }),
  // Issue #1606: a run that is held to its plan's included credit, which only a person opens again.
  "included-credit": Object.freeze({ of: "do", mark: "fix", word: "Waits for you", request: false, since: "Waiting since" }),
  "wait-unclear": Object.freeze({ of: "do", mark: "fix", word: "A wait check unread", request: false, since: "Waiting since" }),
  resident: Object.freeze({ of: "do", mark: "fix", word: "Always on", request: false, since: "Stopped" }),
  // Issue #1580: several runs stopped for one cause, and what waits for it waits behind this one request.
  fault: Object.freeze({ of: "do", mark: "fix", word: "One fault", request: false, since: "Since" }),
  // Issue #1359 (#1462): a dispatcher's workflow that stopped for a person, who resumes or cancels it.
  "workflow-stopped": Object.freeze({ of: "decide", mark: "decide", word: "Workflow stopped", request: false, since: "Stopped" }),
  // Issue #1357: a project's roadmap whose flow may not make a change alone (#1254).
  roadmap: Object.freeze({ of: "decide", mark: "decide", word: "Roadmap", request: false, since: "Asked" }),
  // Issue #1357: what puts a task with an open pull request in Needs you, pi-dispatch's own words on the board's card.
  "merge-left": Object.freeze({ of: "decide", mark: "decide", word: "A merge left to you", request: false, since: "Left" }),
  "follow-ups-stopped": Object.freeze({ of: "do", mark: "fix", word: "Follow-ups stopped", request: false, since: "Stopped" }),
  // Issue #1568: a task whose rounds ended asks once how it ends, and one whose last round left something is a person's to finish.
  "task-end": Object.freeze({ of: "decide", mark: "decide", word: "How should it end?", request: false, since: "Stopped" }),
  "task-ended": Object.freeze({ of: "decide", mark: "decide", word: "Yours to finish", request: false, since: "Ended" }),
  "checks-failed": Object.freeze({ of: "do", mark: "fix", word: "Checks failed", request: false, since: "Since" }),
  conflict: Object.freeze({ of: "do", mark: "fix", word: "Does not merge", request: false, since: "Since" }),
  // And a task with none, whose last run could not start for how pi-dispatch is set up (`work-lanes.mjs` `refusedBySetup`).
  setup: Object.freeze({ of: "do", mark: "fix", word: "Setup problem", request: false, since: "Refused" }),
  // Issue #1358: and a task pi-dispatch keeps itself whose run is over with no change that waits.
  "folder-ended": Object.freeze({ of: "do", mark: "fix", word: "Its run is over", request: false, since: "Ended" }),
});

/** Which of the three an item is (`NEED_GROUPS`), by its kind and what its request is: the one rule, for a tab, a count and a card. */
export const needGroupOf = (item) => (isTodo(item?.request?.question) ? "do" : isProtectedChange(item?.request) ? "change" : NEED_KINDS[item?.kind]?.of ?? "do");
/** The kind a parked row is, before anything is read of it. */
export const requestKindOf = (p) => (typeof p?.resident === "string" ? "resident-question" : p?.reason === "awaiting-approval" ? "approval" : "question");

/** A kind's word for who reads it: a viewer clears nothing, so nothing is said to wait for them. */
const VIEWER_KIND_WORDS = Object.freeze({ "subscription-sign-in": "Waits for a person", "included-credit": "Waits for a person", "merge-left": "A merge left to a person" });
export const needWordOf = (kind, viewer = false) => (viewer ? VIEWER_KIND_WORDS[kind] : null) ?? NEED_KINDS[kind]?.word ?? kind;
/** An item's own word where it has one (a To do's, which is a question's record and no question, issue #1470), else its kind's. */
export const itemWordOf = (item, viewer = false) => item.word ?? needWordOf(item.kind, viewer);

/** Which of the three an item is and its own word, for a place with no tab over it (issue #1573): "Decide · Question". */
export const groupedWordOf = (item, viewer = false) => [...new Set([NEED_GROUPS[needGroupOf(item)], itemWordOf(item, viewer)])].join(" · ");

/** Why each kind came to a person: the item's Why you, pi-dispatch's words; one a council looked at says what came of that (`council-part.mjs` `councilWhy`). */
export const NEED_WHY = Object.freeze({
  question: "pi asked a person, and its run waits for the answer",
  // One a skill asked without a saved conversation (#917): its run ended, so nothing waits in it.
  "question-paused": "pi asked a person and waits in its paused sandbox; the answer goes to it",
  "question-fresh": "pi asked a person and ended; the answer starts a new run of the flow that asked",
  // Several questions answered together (issue #1566), in either mode, that no council looked at: the answer rule drafts for none (`choice-question`).
  "question-set": "pi asked these questions together, and no rule drafts the answers to a set",
  // One a person does outside pi-dispatch (issue #1470), in either mode.
  "question-todo": "only a person can do it; pi-dispatch cannot check it, so it takes your word",
  approval: "the action pi asked for needs a person's approval",
  "resident-question": "an always-on automation asked a person on its page",
  failed: "a failed job stays in its queue until a person retries or removes it",
  doctor: "a machine whose doctor fails may refuse the jobs it takes until it is fixed",
  "subscription-sign-in": "only a person can sign in again; the jobs wait until someone does",
  "subscription-used": "the jobs wait until the subscription resets or a person changes what they run on",
  "included-credit": "a run that started on a plan's included credit goes on with that alone, and only a person can open it",
  "wait-unclear": "a wait check nobody can read keeps its jobs waiting until a person looks",
  resident: "an always-on automation that needs a person stays as it is until one acts",
  fault: "several runs stopped for the same cause, so pi-dispatch starts no more jobs that would hit it",
  "workflow-stopped": "a workflow that stopped for a person starts no step until one resumes or cancels it",
  roadmap: "only a person makes this change to a roadmap",
  "merge-left": "its merge gate left it, and nothing merges it until a person acts",
  // Issue #1309: in place of the stop's own reason (`followUpStopWhyText`), where a later release's is not known here.
  "follow-ups-stopped": "pi went back as often as it may, and the rest is a person's",
  "task-end": "pi went back as often as it may, and only a person says how it ends",
  "task-ended": "its last round is over, and nothing goes back to pi any more",
  "checks-failed": "its pull request has a failed check, and nothing runs on it",
  conflict: "its pull request no longer merges into its base, and nothing runs on it",
  setup: "the next run on it meets the same refusal until a person changes the setup",
  "setup-rerun": "nothing runs on it until a person acts",
  "folder-ended": "its run is over and nothing starts again by itself",
});

/** What a viewer reads of a request in place of its words; `needViewerText` says its council's outcome first where it has one (#1240). */
export const NEED_VIEWER_TEXT = "A person decides this. Only an operator sees the rest.";
/** `readers` names who can read it ("ops and sam", issue #1734), where that is known. */
export const needViewerText = (item, readers = null) => {
  const rest = readers === null ? "Only an operator sees the rest." : `Only ${readers} can read the rest.`;
  if (item.said !== undefined && item.said !== null) return html`${item.said} ${rest}`;
  return readers === null ? NEED_VIEWER_TEXT : `What pi asks, only ${readers} can read.`;
};

/** What an operator reads on a console that takes no change, in place of an item's choices (the card's read-only row). */
export const NEED_READ_ONLY_TEXT = "This console is read-only: the choices are made on one that takes changes.";

/** Who asked, where a run did: pi, or the review of what it made, which left a To do for a test only a person can do (issue #1573). */
export const askerWord = (p) => (p?.question?.review === true ? "the review" : "pi");

/** Beside Answer where the planner's check of whether this console can take the answer could not be read. */
export const NEED_CHECK_UNREAD = "Whether it can be answered here could not be read; the next refresh checks again.";

/**
 * Issue #1357: in place of an approval's buttons where its trigger is not the one it was asked under, whole on its task and in a
 * row's line. Changed or moved: a request names its trigger by its place in the file, so one added above it moves it too.
 */
export const APPROVAL_MOVED_TITLE = "Its automation changed or moved since pi asked";
export const APPROVAL_MOVED_SAYS = "Putting it back lets you decide. Until then nobody can approve or decline this request, and no other run on this task starts. End it, and the task can run again.";
export const APPROVAL_MOVED_SHORT = "Its automation changed or moved since pi asked; putting it back lets you decide. Or end it, and the task can run again.";

/** Issue #1357: the same for an approval a worker took the answer of and whose job is gone since, so that nothing goes on with it. */
export const APPROVAL_LOST_TITLE = "The job that took its answer is gone";
export const APPROVAL_LOST_SAYS = "pi does not go on with the answer. Until the request ends, no other run on this task starts. End it, and the task can run again.";
export const APPROVAL_LOST_SHORT = "The job that took its answer is gone, so pi does not go on. End it, and the task can run again.";
/**
 * Issue #1309: the same for a request whose run has left the run history while it waited. pi would go on from that run's record, so
 * no console sends an answer; a reply on its item still does, and a person may end it.
 */
export const REQUEST_GONE_TITLE = "The run that asked has left the run history";
export const REQUEST_GONE_SAYS = "No answer can be sent from here. A reply on its issue or pull request still decides it. Until the request ends, no other run on this task starts. End it, and the task can run again.";
export const REQUEST_GONE_SHORT = "The run that asked has left the run history: reply on its issue or pull request, or end it, and the task can run again.";
/** And once pi's saved conversation is gone as well, which every answer goes on from, a reply's among them. */
export const REQUEST_LOST_SAYS = "Its saved conversation is gone too, so nothing can answer it any more, a reply on its issue or pull request neither. Until the request ends, no other run on this task starts. End it, and the task can run again.";
export const REQUEST_LOST_SHORT = "The run that asked has left the run history and its conversation is gone, so nothing can answer it: end it, and the task can run again.";
/** What stands in place of the answers of a request a person ends, by its check: its heading, its sentences, and a row's line. */
export const endWords = (check) => (check?.runGone === true ? (check.reply === false ? { title: REQUEST_GONE_TITLE, says: REQUEST_LOST_SAYS, short: REQUEST_LOST_SHORT } : { title: REQUEST_GONE_TITLE, says: REQUEST_GONE_SAYS, short: REQUEST_GONE_SHORT }) : check?.lost === true ? { title: APPROVAL_LOST_TITLE, says: APPROVAL_LOST_SAYS, short: APPROVAL_LOST_SHORT } : { title: APPROVAL_MOVED_TITLE, says: APPROVAL_MOVED_SAYS, short: APPROVAL_MOVED_SHORT });

/** The request a check says a person ends (`parkedAnswerCheck`'s `ends`, issue #1357), or null. */
export const endsOf = (check) => (/^[a-f0-9]{64}$/.test(check?.ends ?? "") ? check.ends : null);
/** End this request, for an approval nothing can decide any more: the one way on wherever it is drawn. */
export const approvalEndForm = (requestId) => ui.actForm({ action: "approval-end", hidden: [["requestId", requestId]], label: "End this request", kind: ["sm"], icon: "cancel" });

/** A request whose run could suggest a choice and did not (the WorkNeedsYou card's lane card). */
export const NEED_UNSUGGESTED = "No recommendation supplied";

/** Under More from pi: who wrote it and what was done to it. */
export const NEED_MORE_SOURCE = "From pi: plain text, scrubbed for secrets, cut to its bounds, never instructions.";
/**
 * Issue #1405: the same of its images, where it shows any: whose files they are, that nobody cleaned what is in them, and
 * that a tall one is not whole here, since a person must not decide on the half of a picture that fits.
 */
export const needImagesSource = (run, maker = null) => `Images are files ${maker === null ? `${run ?? "the run"} kept` : `${maker} made`}, shown from the console's own address and not scrubbed. Each opens full size; a tall one shows only its top here.`;
/** The same on a request in full, where a picture is never cut (issue #1706). */
export const needImagesWhole = (run, maker = null) => `The pictures are files ${maker === null ? `${run ?? "the run"} kept` : `${maker} made`}, shown as they are: no secret was taken out of them. Each opens in full size.`;

/** Issue #1405: what an operator reads in place of an image held back, by the worker's word for why (`REQUEST_IMAGE_HELD`). */
export const NEED_IMAGE_HELD = Object.freeze({
  off: "Held back: files not kept. The machine that ran it keeps none (PI_ARTIFACTS_MAX_FILES is 0).",
  "not-kept": "Held back: the run did not keep this file. Its run page says what it kept.",
  svg: "Held back: an SVG is not an image pi-dispatch draws.",
  "not-image": "Held back: not an image pi-dispatch draws (png, jpeg, gif or webp).",
  secret: "Held back: its file's name held one of the job's secrets.",
});
/** The same of an always-on automation's (issue #1704): it runs on, so there is no run page to look at, and its picture was copied when it asked. */
export const NEED_IMAGE_HELD_OWN = Object.freeze({
  ...NEED_IMAGE_HELD,
  off: "Held back: files not kept. The machine it runs on keeps none (PI_ARTIFACTS_MAX_FILES is 0).",
  "not-kept": "Held back: its machine could not read this file, or keep a copy, when it asked.",
  size: "Held back: larger than one picture may be (maxFileMb of its entry's pages, or PI_ARTIFACTS_MAX_FILE_MB).",
  full: "Held back: the pictures of its open questions are as many as its machine keeps (PI_ARTIFACTS_MAX_RUN_MB).",
  secret: "Held back: its file's name held one of its secrets.",
  leaks: "Held back: the file holds one of its secrets.",
});
/** The same by number, as Checked by pi-dispatch counts what was held back. */
const HELD_COUNTS = Object.freeze({
  off: (n) => `${n} on a machine that keeps no files`,
  "not-kept": (n, own) => (own ? `${n} its machine could not read or keep` : `${n} the run did not keep`),
  svg: (n) => (n === 1 ? "1 is an SVG" : `${n} are SVGs`),
  "not-image": (n) => (n === 1 ? "1 is not an image pi-dispatch draws" : `${n} are not images pi-dispatch draws`),
  secret: (n) => `${n} had a secret in ${n === 1 ? "its name" : "their names"}`,
  size: (n) => `${n} larger than one may be`,
  full: (n) => `${n} past what its machine keeps for its questions`,
  leaks: (n) => `${n} ${n === 1 ? "holds" : "hold"} a secret`,
});
/** What it reads where the image was shown and its file is not there now, by the read's word (`requestImages`). */
export const NEED_IMAGE_GONE = Object.freeze({
  removed: () => "Removed: this run's files are past the days its machine keeps them.",
  replaced: () => "No longer kept. Its run page says what the run kept.",
  away: (host) => `Kept on ${host}, which is not running now: it shows here once ${host} runs again.`,
  closed: () => "Kept, but the machine that keeps it cannot open it now.",
});
/** And of an always-on automation's: its copies stay as long as its question, so one that is not there was removed on its machine. */
export const NEED_IMAGE_GONE_OWN = Object.freeze({ ...NEED_IMAGE_GONE, removed: () => "No longer kept on its machine.", replaced: () => "No longer kept on its machine." });

/** What Needs you means, behind its ? on Home and on Tasks' own list (issue #1325): the kinds, their order, and what is never in it. */
export const NEEDS_YOU_HELP = Object.freeze({
  what: "Needs you",
  body: "What goes no further without a person. Your attention: what you read and decide or do, such as a question, an approval, a To do or a change to a protected file. A goal waits: what a goal needs decided. One press: what one button settles. What holds up the most goals comes first, then Blocking, then High, then what has waited longest. A project's council may settle a question before you see it; a change to a protected file and a To do are always yours. A To do held until a day is not here.",
  docs: "docs/console.md#needs-you",
});

/** Under a request's links (the WorkTaskCalm card): where they open, and why the host stands beside each. */
export const NEED_LINKS_NOTE = "Each opens in a new tab. The console never fetches a link, and always shows its host, so a label cannot hide where it goes.";

/** Whether an answer or a report of a question that waits on its record is in line (issue #1470, the snapshot's `answering`): nobody is asked again before a worker takes it. */
export const recordAnswered = (p) => typeof p?.answering === "string" && (p.question?.mode === "fresh" || isTodo(p.question));

/** How urgent parked row `p` is at `now`: as its run called it, but a To do's nears High with the day it is needed by (issue #1470). */
export const requestPriority = (p, now) => todoPriority(p?.question, p?.request?.priority ?? null, now);

/** A request's priority rank: Blocking, then High, then the rest (#1238's words). */
const PRIO_RANK = Object.freeze({ blocking: 0, high: 1 });

/** The request a parked row is, as the goals name what holds them up (issue #1674), and a task nobody asked about. */
export const holdIdOf = (p) => (p?.reason === "awaiting-approval" ? p.approval?.requestId : p?.question?.id) ?? null;
export const taskHoldId = (item) => `task:${String(item).toLowerCase()}`;
/**
 * How the goals weigh what holds them up (issue #1674): a comparison of two lists of ids (`holdIdOf`, `taskHoldId`) by `held`, the goals' own map (`goalsShown`). What holds up
 * the most goals comes first, then what holds up one with the least slack; one whose slack is not known after the ones where it is. 0 where the goals say nothing of either.
 */
export function goalsWeigh(held) {
  if (held === null || typeof held !== "object") return () => 0;
  const of = (ids) => {
    const rows = ids.filter((id) => typeof id === "string" && Object.hasOwn(held, id)).map((id) => held[id]);
    const slacks = rows.map((r) => r.slack).filter((n) => n !== null);
    return { goals: new Set(rows.flatMap((r) => r.goals)).size, slack: slacks.length === 0 ? Number.MAX_SAFE_INTEGER : Math.min(...slacks) };
  };
  return (a, b) => { const [x, y] = [of(a), of(b)]; return y.goals - x.goals || x.slack - y.slack; };
}

/**
 * The order Needs you lists items in: what holds up the most goals, then the least slack among them (`held`, issue #1674), then Blocking, then High, then the oldest (by `at`), an
 * item whose start is not known last. A To do whose steps are all ticked (`ticked`, issue #1872) goes before the others of its rank: one press settles it. Stable, so items of one rank and age keep the order they were built in. `hold` the ids an item has in `held`.
 */
export function needsYouOrder(items, held = null) {
  const rank = (item) => PRIO_RANK[item?.prio] ?? 2;
  const at = (item) => (Number.isFinite(item?.at) ? item.at : Infinity);
  const weigh = goalsWeigh(held);
  return items.map((item, i) => ({ item, i })).sort((a, b) => weigh(a.item?.hold ?? [], b.item?.hold ?? []) || rank(a.item) - rank(b.item) || (b.item?.ticked === true) - (a.item?.ticked === true) || at(a.item) - at(b.item) || a.i - b.i).map(({ item }) => item);
}

/**
 * The open requests among the snapshot's parked rows whose words a load reads (`requestTexts`): the most urgent
 * `NEEDS_YOU_HOME_MAX` of each kind, by the same order, so a page asks for exactly what its rows can draw: none of one its
 * project's council has at `now`, which is not a person's yet (#1240), and no To do a person holds until a day (#1470). `of` keeps the
 * ones of one tab (`needGroupOf`, issue #1573), the one Home draws.
 */
export function needsYouRequestIds(snapshot, now = null, of = null) {
  // Parked rows that could not be read draw no request, so none of their words are asked for.
  if (snapshot?.parkedUnreachable) return { questions: [], approvals: [] };
  const rows = (Array.isArray(snapshot?.parked) ? snapshot.parked : []).filter((p) => p && p.answered !== true && typeof p.answering !== "string" && !councilHas(p.council, now) && todoHeld(p.question, now) === null && (of === null || needGroupOf({ kind: requestKindOf(p), request: p }) === of));
  // Issue #1461: a question by when it opened, as its row is drawn (`waitingSinceOf`), so the rows read are the rows shown.
  const ordered = needsYouOrder(rows.map((p) => ({ p, prio: requestPriority(p, now), at: waitingSinceOf(p), hold: [holdIdOf(p)], ticked: todoReady(p.question) })), snapshot?.goalsHeld);
  const questions = ordered.filter(({ p }) => p.reason !== "awaiting-approval" && /^[a-f0-9]{64}$/.test(p.question?.id ?? "")).slice(0, NEEDS_YOU_HOME_MAX).map(({ p }) => p.question.id);
  const approvals = ordered.filter(({ p }) => p.reason === "awaiting-approval" && /^[a-f0-9]{64}$/.test(p.approval?.requestId ?? "")).slice(0, NEEDS_YOU_HOME_MAX).map(({ p }) => p.approval.requestId);
  return { questions: [...new Set(questions)], approvals: [...new Set(approvals)] };
}

/** Whether an image of a request's detail is one to draw (issue #1405): the worker kept its file and judged it an image. */
const shownImage = (image) => typeof image?.file === "string" && image.held === undefined;

/** The name of the pictures parked row `p` shows where an always-on automation asks (issue #1704), or null for a run's. */
export const askPicturesOf = (p) => (typeof p?.resident === "string" ? askPicturesIdOf(p.question?.id, p.question?.askedRunId) : null);

/**
 * Issue #1405: the runs whose kept files the images of these requests are, `[{ runId, host }]`, for the read of whether each
 * is still kept (`requestImages`): a request that shows no image names none. An always-on automation's question names its own
 * pictures, `{ ask, host }` (issue #1704), its words read with its choices (`questionChoices`).
 */
export function needsYouImageRuns(snapshot, texts) {
  const out = [];
  for (const p of Array.isArray(snapshot?.parked) ? snapshot.parked : []) {
    const id = p?.reason === "awaiting-approval" ? p.approval?.requestId : p?.question?.id;
    const request = texts !== null && typeof texts === "object" && typeof id === "string" && Object.hasOwn(texts, id) ? texts[id]?.request : null;
    // Issue #1566: a set's images stand in the details of its questions.
    const shows = everyDetailOf(request).some((d) => Array.isArray(d?.images) && d.images.some(shownImage));
    const host = typeof request?.imagesHost === "string" ? request.imagesHost : null;
    const ask = askPicturesOf(p);
    if (shows && ask !== null) out.push({ ask, host });
    else if (shows && typeof p.jobId === "string" && !out.some((r) => r.runId === p.jobId)) out.push({ runId: p.jobId, host });
  }
  return out;
}

/**
 * A request's details with their images as this console draws them (issue #1405): each image `{ file, caption, size, href }`
 * where it is drawn, its address the console's own kept-file route and never one the agent wrote, or `{ file, caption, why,
 * gone? }`, the sentence in its place (`gone` where it was shown and its file is not there now). `run` is the run that
 * asked, or `ask` the pictures of an always-on automation's question (`askPicturesOf`), and `kept` what `requestImages` read of its files; with nothing read, an image is drawn and the route answers for
 * its file. What the worker judged an image is drawn only while the store still says so of a file of that name.
 */
export function requestDetailsOf(request, { run = null, ask = null, kept = null } = {}) {
  if (!Array.isArray(request?.details)) return request?.details;
  const host = typeof request.imagesHost === "string" ? request.imagesHost : null;
  const [HELD, GONE] = ask === null ? [NEED_IMAGE_HELD, NEED_IMAGE_GONE] : [NEED_IMAGE_HELD_OWN, NEED_IMAGE_GONE_OWN];
  const imageOf = (image) => {
    const { file, caption } = image;
    if (image.held !== undefined) return { file, caption, why: HELD[Object.hasOwn(HELD, image.held) ? image.held : "not-kept"] };
    const now = kept?.state === "kept" ? (Object.hasOwn(kept.files ?? {}, file) ? kept.files[file] : null) : undefined;
    if (now === null) return { file, caption, why: GONE.replaced(), gone: true };
    if (kept?.state === "removed") return { file, caption, why: GONE.removed(), gone: true };
    if (kept?.state === "away") return { file, caption, why: GONE.away(kept.host ?? host), gone: true };
    if (kept?.state === "closed") return { file, caption, why: GONE.closed(), gone: true };
    if (now !== undefined && !ARTIFACT_IMAGE_TYPES.includes(now.type)) return { file, caption, why: HELD["not-image"] };
    return { file, caption, size: now?.size ?? image.size, href: artifactFileHref(ask === null ? { id: run } : { ask }, file, host) };
  };
  return request.details.map((d) => (Array.isArray(d?.images) ? { ...d, images: d.images.filter((i) => typeof i?.file === "string").map(imageOf) } : d));
}

/** Issue #1405: how many of a request's images were held back and why ("2 images: 1 the run did not keep, 1 is an SVG"), or null. */
export function heldImagesText(request, { own = false } = {}) {
  const held = request?.held?.images;
  const rows = held !== null && typeof held === "object" ? Object.keys(HELD_COUNTS).filter((why) => Number.isSafeInteger(held[why]) && held[why] > 0) : [];
  const n = rows.reduce((sum, why) => sum + held[why], 0);
  return n === 0 ? null : `${imagesText(n)}: ${rows.map((why) => HELD_COUNTS[why](held[why], own)).join(", ")}`;
}

/** Issue #1416: how many hosts a question asked to reach and the worker left out (`held.hosts`), never which: the name is what may be the secret. */
export function heldHostsText(request) {
  const n = request?.held?.hosts;
  return !Number.isSafeInteger(n) || n < 1 ? null : `${n === 1 ? "1 host" : `${n} hosts`} it asked to reach left out: a part of ${n === 1 ? "it" : "each"} may be a secret`;
}

/**
 * What the worker replaced or left out of a request's words (`request.held`), in one line, or null where nothing was: secrets, links,
 * blocked items, images and hosts. The one text of it, for a run's request and an always-on automation's.
 */
export function heldWords(request, { own = false } = {}) {
  const n = (key, one, many = `${one}s`) => { const v = request?.held?.[key]; return Number.isSafeInteger(v) && v > 0 ? `${v} ${v === 1 ? one : many}` : null; };
  const [secrets, links, blocks] = [n("secrets", "secret"), n("links", "link"), n("blocks", "blocked item")];
  const said = [secrets && `${secrets} replaced`, links && `${links} left out`, blocks && `${blocks} left out`, heldImagesText(request, { own }), heldHostsText(request)].filter(Boolean);
  return said.length === 0 ? null : said.join("; ");
}

/** Issue #1405: how many images were held back that no detail lists, their names being what could not be said. */
export const heldUnnamedOf = (request) => (Number.isSafeInteger(request?.held?.images?.secret) ? request.held.images.secret : 0);

/** An item's mark: its shape says the kind, its colour repeats it (the WorkShell card's marks). */
export function markHtml(kind, { viewer = false } = {}) {
  return ui.mark(NEED_KINDS[kind]?.mark ?? "fix", { you: !viewer });
}

/** What a request a member of its council flagged is marked with (#1240): an operator's row, card and task say it, and anyone else's row says the same in its sentence. */
export const NEED_FLAGGED = "Flagged by the council";
/**
 * An item's mark, as a word of `kit.mjs` `MARKS` or null for an empty slot: the one rule, which a row of another list that stands for the
 * item follows too (`pageMarks`, panels/overview.mjs). A request a council flagged is a fault first. A To do (issue #1470) is a question's
 * record and no question: nothing here answers it, a person does it outside. One held until a day asks nobody before it.
 */
export const markOfItem = (item) => (item.flagged === true ? "fix" : item.onHold === true ? null : isTodo(item.request?.question) ? "todo" : NEED_KINDS[item.kind]?.mark ?? "fix");
/** That mark drawn, or the triangle of a flagged request, whose words stand beside it wherever it is drawn. */
export const itemMark = (item, { viewer = false } = {}) => (item.flagged === true ? ui.mark("fix", { beside: true }) : ui.mark(markOfItem(item), { you: !viewer }));

/** Priority as a glyph and a word on a neutral ground; only Blocking and High show. */
export function prioHtml(prio) {
  if (prio !== "blocking" && prio !== "high") return null;
  return html`<span class="ny__prio" title="Priority: ${prio}">${ui.icon("flag", { size: "sm" })}${prio === "blocking" ? "Blocking" : "High"}</span>`;
}

/** Its reference, a link where it has a page (`refHref`, leaving the console when `refOut`); a link refused is text. */
function refOf(item) {
  const ref = typeof item.ref === "string" && item.ref !== "" ? item.ref : "-";
  try {
    return ui.needRef({ ref, title: item.refTitle ?? null, href: typeof item.refHref === "string" ? item.refHref : null, out: item.refOut === true });
  } catch {
    return ui.needRef({ ref, title: item.refTitle ?? null });
  }
}

/** The item's top line: mark, project, reference, kind (not in a narrow card), priority, waited. */
function topHtml(item, now, { kind = true, group = false, viewer = false } = {}) {
  // Issue #1573: where no tab over it says it, which of the three it is, before what it is.
  const says = kind ? (group ? groupedWordOf(item, viewer) : itemWordOf(item, viewer)) : group ? NEED_GROUPS[needGroupOf(item)] : "";
  return html`<div class="ny__top">${item.answered === true ? null : itemMark(item, { viewer })}${item.project ? html`<span class="wf-ptag${Number.isSafeInteger(item.slot) ? ` wf-ptag--${item.slot}` : ""}">${item.project}</span>` : null}${refOf(item)}${says === "" ? null : html`<span class="ny__kind">${says}</span>`}${item.flagged === true && !viewer && item.answered !== true ? html`<span class="ny__prio">${ui.icon("attention", { size: "sm" })}${NEED_FLAGGED}</span>` : null}${prioHtml(item.prio)}${item.todoOf && !viewer ? todoForOne(item.todoOf.words) : null}${Number.isFinite(item.at) ? timeHtml(item.at, now, { since: item.since ?? NEED_KINDS[item.kind]?.since ?? "Since", cls: "ny__when" }) : null}</div>`;
}

/**
 * The text it says first: the agent's quoted, who asked under it; pi-dispatch's plain. Where the agent's words are not
 * there, who asked, and why where the read failed (`unread`); a request of an older runner, or one whose record is gone,
 * has no words to read. Issue #1495: quoted words keep their line breaks (`.ny__body`), as a detail's body does, since an
 * agent that writes its question as lines (a first line, a list of steps, an address) read as one paragraph, tidied and in a
 * row or a card (`compact`) with no blank line (`quotedLinesOf`); and `whole` (a full item: its task's page) draws an
 * always-on automation's words whole (`leadWhole`) where a card cuts them, unless the panel's share was spent
 * (`wholeWithin`), where they stay cut with the way to read them whole on its page.
 */
function leadHtml(item, { whole = false, compact = false } = {}) {
  const by = item.by ? html`<span class="wf-pi wf-pi--sm">pi</span>${item.by}` : null;
  if (typeof item.lead !== "string" || item.lead === "") {
    if (!item.quote || (!item.by && !item.unread)) return null;
    return html`<p class="ny__s">${item.by ?? null}${item.by && item.unread ? ". " : null}${item.unread ?? null}</p>`;
  }
  const drawnWhole = whole && typeof item.leadWhole === "string" && item.leadWhole !== "";
  const words = drawnWhole ? item.leadWhole : item.lead;
  const more = whole && !drawnWhole && item.leadCut === true && typeof item.wholeHref === "string" ? html`<p class="ny__s"><a class="link" href="${item.wholeHref}">${RESIDENT_WORDS_WHOLE}</a></p>` : null;
  if (item.quote) return html`<blockquote class="ny__q"><p><span class="ny__body">“${quotedLinesOf(words, { compact })}”</span></p>${by ? html`<footer>${by}</footer>` : null}</blockquote>${more}`;
  // Issue #1462: an always-on automation's question whose words could not be read says its cue, pi-dispatch's own words, and
  // that, as Needs you's row does: the cue alone would read as all it asked. No other item has an unread line beside a lead.
  return html`<p class="ny__lead">${item.lead}</p>${item.unread ? html`<p class="ny__s">${item.unread}</p>` : null}`;
}

/** A part of a request the agent wrote, in full (#1239: every part says who wrote it): its words, and the mark its folds have. */
export const byAgent = (words) => html`${words} <span class="ny__who">· pi</span>`;

/**
 * What changed since a person settled it (issue #1568), first, since it is why the question is back; then Why you, the gate, pi
 * suggests or What to do, Blocks and Spent: each only where it is known. In full (`full`) those the agent wrote say so.
 */
function factsHtml(item, { full = false, now = null } = {}) {
  const pis = (words) => (full ? byAgent(words) : words);
  // Issue #1462: an always-on automation's To do is its own words, credited to it by name.
  const author = typeof item.todoOf?.resident === "string" ? item.todoOf.resident : null;
  const its = author === null ? pis : (words) => (full ? html`${words} <span class="ny__who">· ${author}</span>` : words);
  // Issue #1470: a To do has its steps, its day and its cost outside in place of a suggestion.
  const todo = item.todoOf && item.answered !== true ? todoFacts(item.todoOf.question, item.todoOf.words, { now, act: item.todoOf.act, full, project: item.todoOf.project ?? null, said: its, author, env: item.todoOf.env, href: item.todoOf.href, answer: full ? item.todoAnswer ?? null : null}) : [];
  const facts = [...(item.changed ? [["What changed", pis(item.changed)]] : []), ...(item.why ? [["Why you", item.why]] : []), ...todo, ...(item.gate ? [["Gate", item.gate]] : []), ...(item.todo ? [["What to do", item.todo]] : item.suggest ? [["pi suggests", pis(item.suggest)]] : []), ...(item.blocks ? [["Blocks", its(item.blocks)]] : []), ...(item.spent ? [["Spent", item.spent]] : [])];
  return facts.length === 0 ? null : html`<dl class="ny__f">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
}

/** A fold of the design's (`.wf-fold`), closed unless `open`. */
export function foldHtml(title, body, { open = false, sub = null } = {}) {
  return html`<details class="wf-fold"${open ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub ? html`<span>${sub}</span>` : null}</summary><div class="wf-fold__b">${body}</div></details>`;
}

const imagesText = (n) => `${n} image${n === 1 ? "" : "s"}`;
/** How many images a detail draws, or would where its file is there, and how many of it were held back. A load that may not
 * hold them says the numbers alone (`imageCount`, `heldCount`, pages.mjs `withoutImages`). */
const imagesIn = (d) => (Array.isArray(d?.images) ? d.images.filter((i) => i.href !== undefined || i.gone === true).length : d?.imageCount ?? 0);
const heldIn = (d) => (Array.isArray(d?.images) ? d.images.filter((i) => i.href === undefined && i.gone !== true).length : d?.heldCount ?? 0);
/** Who wrote a detail, with its images: "the agent · 1 image, 1 held back", "the agent, 2 held back". */
const detailSub = (d, by = "pi") => `${by}${imagesIn(d) > 0 ? ` · ${imagesText(imagesIn(d))}` : ""}${heldIn(d) > 0 ? `, ${heldIn(d)} held back` : ""}`;

/** The numbers alone, for a load that may not hold a detail's images (the Assistant's): "1 image, 1 held back"; null where the images themselves are here, or there are none. */
export function imagesCounted(d) {
  if (Array.isArray(d?.images) || imagesIn(d) + heldIn(d) === 0) return null;
  return [imagesIn(d) > 0 ? imagesText(imagesIn(d)) : null, heldIn(d) > 0 ? `${imagesIn(d) > 0 ? heldIn(d) : imagesText(heldIn(d))} held back` : null].filter((x) => x !== null).join(", ");
}
/** The images held back that no detail lists, since their names are what could not be said; null for none. */
export const heldUnnamedText = (n) => (n > 0 ? `${imagesText(n)} held back, and not named here: ${n === 1 ? "its name holds" : "their names hold"} a secret.` : null);

/**
 * A detail's images (issue #1405, the card's figures): each in a frame of 320 by 240 at most, opening full size in a new
 * tab, with its caption, its name, its size and the run that kept it; or, where it is not drawn, the caption, the name and
 * why. The caption is the figure's, so a screen reader hears it once: the picture has no text of its own beside it, and the
 * link's name says what it opens and where.
 */
export function figuresHtml(list, run) {
  if (!Array.isArray(list) || list.length === 0) return null;
  return html`<div class="ny__figs">${list.map((i) => i.href === undefined
    ? html`<figure class="ny__fig"><figcaption>${i.caption}<span>${i.file}</span></figcaption><p class="ny__s">${ui.icon(i.gone === true ? "info" : "attention", { size: "sm" })}${i.why}</p></figure>`
    : html`<figure class="ny__fig"><a class="ny__img" href="${i.href}" target="_blank" rel="noopener noreferrer" aria-label="Open ${i.file} full size, in a new tab"><img class="ny-img" src="${i.href}" alt="" loading="lazy"></a><figcaption>${i.caption}<span>${[i.file, artifactSizeText(i.size), ...(typeof run === "string" ? [`kept by ${run}`] : [])].join(" · ")}</span></figcaption></figure>`)}</div>`;
}

/**
 * In short and the request's own fields, each a fold of the accordion, then what pi-dispatch checked (`checked`); null
 * when the request carries none of its own, since a request of an older runner, or one whose words were not read, is
 * its ask and choices with nothing folded (the card's older-runner row).
 */
function moreParts(more, checked = null, folds = null, by = "pi") {
  // In full on its task (`folds`), what pi-dispatch checked and what the page adds are drawn for every request, one without
  // a word of pi's own too: there is no row above them to open.
  if (!more && folds === null) return null;
  more = more ?? {};
  const own = Array.isArray(checked) && checked.length > 0 ? foldHtml("Checked by pi-dispatch", html`<dl class="ny__f">${checked.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`, { sub: "pi-dispatch" }) : null;
  const details = Array.isArray(more.details) ? more.details : [];
  const links = Array.isArray(more.links) ? more.links : [];
  const effects = Array.isArray(more.effects) ? more.effects : [];
  const acc = [
    ...details.map((d, i) => foldHtml(d.title, html`${requestTableHtml(d.table, { label: d.title, now: more.now }) ?? html`<p class="ny__body">${linesOf(d.body)}</p>`}${figuresHtml(d.images, more.run)}`, { open: i === 0, sub: detailSub(d, by) })),
    ...(effects.length > 0 ? [foldHtml("What each choice does", html`<ul class="ny__list">${effects.map((e) => html`<li><b>${e.label}</b>: ${e.effect}</li>`)}</ul>`, { sub: by })] : []),
    ...(typeof more.change === "string" ? [foldHtml("What would change pi's mind", html`<p class="ny__body">If ${more.change}</p>`, { sub: by })] : []),
    ...(links.length > 0 ? [foldHtml("Links", html`<ul class="ny__list">${links.map((l) => html`<li>${linkOf(l)} ${ui.icon("globe", { size: "sm" })} <span class="ny__host">${hostOf(l.url)}</span></li>`)}</ul><p class="ny__s">${NEED_LINKS_NOTE}</p>`, { sub: `${by} · ${links.length}` })] : []),
    ...(folds?.council ?? []),
    ...(own === null ? [] : [own]),
    ...(folds?.after ?? []),
  ];
  const short = typeof more.summary === "string" && more.summary !== "" ? html`<p class="ny__short"><b>In short</b> ${folds === null ? more.summary : byAgent(more.summary)}</p>` : null;
  if (folds === null && short === null && acc.length === (own === null ? 0 : 1)) return null;
  const images = details.reduce((n, d) => n + imagesIn(d), 0);
  const held = details.reduce((n, d) => n + heldIn(d), more.held ?? 0);
  const said = [short ? "In short" : null, details.length > 0 ? `${details.length} detail${details.length === 1 ? "" : "s"}` : null, images > 0 ? imagesText(images) : null, held > 0 ? `${imagesText(held)} held back` : null, links.length > 0 ? `${links.length} link${links.length === 1 ? "" : "s"}` : null].filter(Boolean);
  return { short, acc: acc.length > 0 ? html`<div class="ny__acc">${acc}</div>` : null, count: said.length > 0 ? said.join(", ") : null, drawn: details.some((d) => Array.isArray(d?.images) && d.images.some((i) => i.href !== undefined)) };
}

/** A link the agent gave, opened in a new tab and never fetched; its label alone where the kit will not draw its address. */
export const linkOf = (l) => {
  try {
    return ui.outLink({ href: l.url, label: l.label });
  } catch {
    return html`<span>${l.label}</span>`;
  }
};

// Keep a route to the supplied evidence even in a narrow card. It is the agent's
// link, not an endorsement. Preserve the host and the same URL gate as the full list.
export function firstEvidence(item) {
  const link = item.more?.links?.[0];
  if (!link || typeof link.url !== "string" || typeof link.label !== "string") return null;
  try {
    return html`Evidence · ${ui.outLink({ href: link.url, label: link.label })} <span class="ny__host">${hostOf(link.url)}</span>`;
  } catch {
    return "Evidence link unavailable";
  }
}

export const linkedTask = (item) => item.linkedRef ? html`Linked task ${item.linkedHref ? html`<a class="link" href="${item.linkedHref}">${item.linkedRef}</a>` : item.linkedRef}` : null;
export const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

/** Under what the agent wrote, folded or in full: who wrote it, what was done to it and, of its images, what was not. */
const sourceHtml = (item, parts) => html`<p class="ny__src">${NEED_MORE_SOURCE}${parts.drawn ? ` ${needImagesSource(item.more.run, item.more.maker)}` : ""}</p>`;

/** More from pi, folded under a row: what the agent wrote beyond the ask. */
function moreHtml(item) {
  const parts = moreParts(item.more, item.checked);
  if (parts === null) return null;
  return html`<div class="ny__more">${foldHtml("More from pi", html`${parts.short}${parts.acc}${sourceHtml(item, parts)}`, { sub: parts.count })}</div>`;
}

/**
 * Issue #1495: the items one panel draws in full, each always-on automation's words whole (`leadWhole`) while they fit the
 * panel's share (`residentWordsWhole`, the budget the resident's page keeps), in the order drawn; past it an item keeps
 * its cut words, so no task's page of questions outgrows a console's live stream (`REQ-RESIDENT-SERVICES`).
 */
export function wholeWithin(items) {
  const list = Array.isArray(items) ? items : [];
  // An automation's request (its In short, details and links, `more`) counts with its words, since a full item draws both; past
  // the share both stay off, its words cut and the way to read it all on its page (`leadCut`, `wholeHref`).
  const asked = (it) => (it?.kind === "resident-question" && it.more ? JSON.stringify([it.more.summary ?? null, it.more.details ?? null, it.more.links ?? null]) : "");
  const sized = (it) => (typeof it?.leadWhole === "string" ? `${it.leadWhole}${asked(it)}` : asked(it) !== "" ? asked(it) : null);
  const whole = residentWordsWhole(list.map(sized));
  return list.map((it, i) => (sized(it) === null || whole.has(i) ? it : { ...it, leadWhole: null, ...(asked(it) !== "" ? { more: null, leadCut: true } : {}) }));
}

/**
 * Issue #1495: an always-on automation's item drawn where its task is the subject (its page, the board's open task): its
 * reference is the automation that asked, linked to its page, as before the row named the task.
 */
export const onItsTask = (it) => (it?.kind === "resident-question" && !it.linkedRef && typeof it.asker === "string" ? { ...it, ref: it.asker, refTitle: null, refHref: it.pageHref ?? null, refOut: false } : it);

/** How many choices a card in a lane draws (the WorkTasksCalm card: "at most two choices"); the rest are on its task. */
export const NEED_CARD_CHOICES = 2;

/**
 * One item, drawn at `size`: `row` (a card's rows, Home), `card` (a lane, the board) or `full` (its task). `viewer` draws
 * a request's item without its words or controls (`NEED_VIEWER_TEXT`), whatever the item holds. `solid` lets its
 * suggested answer be the one solid button the card it is in may have (the WorkNeedsYou card: on Home, the first item's;
 * on the board each lane card is a card of its own). `open` marks the card whose task is open beside the board. `top`
 * false leaves out an item's top line in full, where its page has said its project, reference, kind and wait already.
 */
export function needItemHtml(item, { size = "row", now = null, viewer = false, solid = false, open = false, top: head = true } = {}) {
  const request = NEED_KINDS[item.kind]?.request === true;
  const cardCls = `tk ny ny--card${open ? " tk--open" : ""}`;
  // Issue #1309: what went wrong on its pull request while it waits for the answer, numbers alone, so every role reads it.
  const beside = item.beside ? html`<p class="tk__say tone-attention">${ui.icon("attention", { size: "sm" })}<span>${item.beside}</span></p>` : null;
  if (viewer && request) {
    // Its kind, project, reference, priority and wait, and nothing it says or offers: the card's viewer row has no
    // control, and its reference still leads to the item.
    const top = head || size !== "full" ? topHtml(item, now, { kind: size !== "card", group: size !== "row", viewer }) : null;
    if (size === "full") return html`<div class="ny ny--full">${top}<p class="ny__s">${needViewerText(item)}</p>${beside}${item.counts || item.councilText ? html`<dl class="wf-props">${item.counts ? html`<div><dt>The request</dt><dd>${item.counts}</dd></div>` : null}${item.councilText ? html`<div><dt>Council</dt><dd><span>${item.councilText}</span></dd></div>` : null}</dl>` : null}</div>`;
    return size === "card" ? html`<article class="${cardCls}">${top}<p class="ny__s">${needViewerText(item)}</p>${beside}</article>` : html`<li class="ny">${top}<p class="ny__s">${needViewerText(item)}</p>${beside}</li>`;
  }
  const linked = linkedTask(item);
  const target = linked ? html`<p class="ny__s">${linked}</p>` : null;
  const evidence = size === "full" ? null : firstEvidence(item);
  const effect = html`${item.result && !item.readOnly ? html`<p class="ny__s">${item.result}</p>` : null}${evidence ? html`<p class="ny__s">${evidence}</p>` : null}`;
  const title = item.title ? html`<b class="ny__t">${size === "card" && typeof item.titleHref === "string" ? html`<a href="${item.titleHref}">${item.title}</a>` : item.title}</b>` : null;
  let answer = null;
  if (item.answer && !item.readOnly) {
    try {
      answer = ui.needAnswerForms({ ...item.answer, solid, ...(size === "card" ? { max: NEED_CARD_CHOICES } : {}) });
    } catch {
      answer = null;
    }
  }
  // Issue #1495: an always-on automation's question, its choices as buttons that open its own preview (`question-answer`).
  else if (item.residentAnswer && !item.readOnly) {
    try {
      answer = ui.questionButtons({ ...item.residentAnswer, solid, ...(size === "card" ? { max: NEED_CARD_CHOICES } : {}) });
    } catch {
      answer = null;
    }
  }
  // Issue #1470: a To do's buttons each lead to its form with that choice picked; on the day it waited for, what it asks first is that,
  // and one whose report came back says who reported it. None of them is solid where its words could not be read.
  const todo = item.todoOf ?? null;
  const links = todo?.act && size !== "full" ? todoLinks(todo.question, { href: todo.href, todo: todo.words, resident: todo.resident ?? null, folder: todo.folder === true, now, solid: solid && todo.words !== null && todo.words !== undefined, most: size === "card" ? NEED_CARD_CHOICES : 3 }) : null;
  const cameBack = todo === null || item.answered === true ? null : todoReturnedHtml(todo.question, todo.words, now);
  const came = todo === null || item.answered === true ? null : cameBack ?? todoBackText(todo.question, todo.words, now);
  const back = came === null ? null : html`<p class="ny__lead">${came}</p>${cameBack === null ? todoHoldNoteHtml(todo.words) : null}`;
  // Issue #1872: a tick tells pi nothing, so one that is done and not sent says so wherever its press is.
  const ready = todo === null || item.answered === true || !todoReady(todo.question, now) ? null : html`<p class="ny__s">${todoReadyText(todo.question, todo.words, todo.resident ?? null).replace(/^./, (c) => c.toUpperCase())}</p>`;
  const after = item.readOnly ? null : links !== null ? todoAfterText(item.ref, todo.words, { resident: todo.resident ?? null, folder: todo.folder === true }) : item.after;
  // In full, an Answer that leads elsewhere is the one thing to press there, so it may be the solid one.
  const own = size === "full" && solid && !answer && !item.readOnly && typeof item.answerHref === "string" ? ui.btn({ href: item.answerHref, kind: ["sm", "answer"], icon: "comment", label: "Answer" }) : links ?? item.acts ?? null;
  const acts = answer || own || after ? html`<div class="ny__acts">${answer}${own}${after ? html`<span class="ny__after">${after}</span>` : null}</div>` : null;
  const ro = item.readOnly && request ? html`<p class="ny__s">${NEED_READ_ONLY_TEXT}</p>` : null;
  const detail = item.detail ? html`<p class="ny__s">${item.detail}</p>` : null;
  if (size === "card") {
    // Issue #1240: a council's advice is the choice its button marks, so it is said first, and pi's own stands beside it.
    const advice = item.advice ? html`<p class="ny__s">The council advises ${item.advice}</p>` : null;
    const name = request ? itemWordOf(item) : NEED_KINDS[item.kind]?.mark === "fix" ? "Technical blocker" : itemWordOf(item, viewer);
    const suggest = item.todoOf ? todoBriefHtml(item.todoOf.question, item.todoOf.words, now) : item.todo ? null : item.suggestShort ?? item.suggest ? html`<p class="ny__s">pi suggests ${item.suggestShort ?? item.suggest}</p>` : item.unsuggested ? html`<p class="ny__s">${NEED_UNSUGGESTED}</p>` : null;
    const blocks = item.blocksShort ?? item.blocks ? html`<p class="ny__s">${ui.icon("chain", { size: "sm" })}Blocks ${item.blocksShort ?? item.blocks}</p>` : null;
    const parts = moreParts(item.more);
    const asked = item.answer ?? item.residentAnswer ?? null;
    const choices = answer && asked ? (asked.approve || asked.options === "approve-decline" ? 2 : 0) + (Array.isArray(asked.choices) ? asked.choices.length : 0) : 0;
    const left = choices - NEED_CARD_CHOICES;
    const more = parts?.count || left > 0 ? html`<p class="ny__s">${ui.icon("layers", { size: "sm" })}More on its task: ${[...(left > 0 ? [`${left} more ${left === 1 ? "choice" : "choices"}`] : []), ...(parts?.count ? [parts.count] : [])].join(", ")}</p>` : null;
    // What follows the buttons on Home is the row's: a lane card says only what stops its answer.
    const said = after === NEED_CHECK_UNREAD || item.waitsTurn === true ? html`<span class="ny__after">${after}</span>` : null;
    const answerLink = !answer && !item.readOnly && typeof item.answerHref === "string" ? html`${ui.btn({ href: item.answerHref, kind: ["sm", "answer"], icon: "comment", label: "Answer" })}${typeof item.pageHref === "string" ? ui.btn({ href: item.pageHref, kind: ["sm"], icon: "chev-r", label: "Open its page" }) : null}` : null;
    const cardActs = answer || answerLink || links || item.acts ? html`<div class="ny__acts">${answer ?? answerLink ?? links ?? item.acts}${said}</div>` : null;
    const meta = item.meta ? html`<p class="tk__meta">${item.meta}</p>` : null;
    // `data-slot-here`: the card a choice's preview is for, marked while that stands above the lanes (`script.mjs` `openSlot`).
    return html`<article class="${cardCls}" data-slot-here>${topHtml(item, now, { kind: false, group: true, viewer })}${target}<p class="ny__s">${name}</p>${title}${back ?? leadHtml(item, { compact: true })}${effect}${detail}${item.fold ?? null}${beside}${advice}${suggest}${ready}${blocks}${more}${ro}${cardActs}${meta}</article>`;
  }
  if (size === "full") {
    // Issue #1462: an always-on automation's To do is its own words, so its folds are credited to it by name.
    const parts = moreParts(item.more, item.checked, item.folds ?? null, typeof item.todoOf?.resident === "string" ? item.todoOf.resident : "pi");
    // `data-slot-here`: beside the board a choice's preview opens right under the item, not under the panel's whole length.
    return html`<div class="ny ny--full" data-slot-here>${head || target ? topHtml(item, now, { group: true, viewer }) : null}${target}${title}${back}${leadHtml(item, { whole: true })}${effect}${detail}${beside}${parts?.short ?? null}${factsHtml(item, { full: true, now })}${ro}${acts}${item.ways ?? null}${parts?.acc ?? null}${parts === null || !item.more ? null : sourceHtml(item, parts)}</div>`;
  }
  // What pi-dispatch raised of a task says its second line here too: why none goes back, or what is wrong beside what stopped it.
  // `data-slot-here`: on Home a choice's preview opens right under its row, not under every row after it.
  return html`<li class="ny" data-slot-here>${topHtml(item, now, { viewer })}${target}${title}${back}${leadHtml(item, { compact: true })}${effect}${item.raised === true ? detail : null}${beside}${factsHtml(item, { now })}${moreHtml(item)}${ro}${acts}</li>`;
}
