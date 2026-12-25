/**
 * How a task ends (issue #1568, `REQ-TASK-ROUNDS`, the WorkQuestions card's `p-wq-end`): asked once on the task's page, by pi-dispatch and
 * not by pi, where its rounds are used, a round found nothing new, or the next would pass what the task may cost. The rounds it had, what
 * is left, and the ways it can end, each explained beside the picked one, in the form of any set of questions.
 *
 * ONE ACTION FOR ALL OF IT (`task-end`, follow-up-ask-actions.mjs), previewed: a round is a paid run, a merge opens issues that anyone who
 * reads the repository can read, and a close closes. Which ends are offered is the worker's rule (`taskEndsOffered`), so the page never
 * offers what the action would refuse.
 *
 * The suggestion is a rule's and not a model's: a smaller change where the last round found the same again, one last round else. A viewer
 * reads the rounds and how many things are left, and that a person decides.
 */
import { TASK_END_ROUNDS, taskEndsOffered } from "@edgehero/pi-dispatch/follow-up";
import { FINISH_LINES_MAX, FINISH_LINE_CHARS } from "@edgehero/pi-dispatch/finish-line";
import { followUpProblemText, followUpSpentText } from "../follow-up-words.mjs";
import { html, linesOf } from "./html.mjs";
import * as ui from "./kit.mjs";
import { SET_WORDS } from "./question-set-part.mjs";
import { moneyHtml } from "./panels/common.mjs";

/** The card's words, for the ledger, the board's own button and the tests. */
export const END_WORDS = Object.freeze({
  title: "How should this task end?",
  choose: "Choose how it ends",
  once: "Whatever you pick, this task does not ask again.",
  close: "Close this task",
  closeDoes: "Close this task closes its pull request and its issue without merging. The branch stays.",
  last: "One last round",
  smaller: "Make it smaller",
  merge: "Merge it now",
  own: SET_WORDS.own,
  ownNote: "Set the finish line yourself",
  ownTitle: "What it is done by",
  ownBox: "One line for each thing that is then true",
  ownDoes: "These lines replace Done means. pi gets one last round to make them true.",
  suggested: "suggested",
  next: SET_WORDS.next,
  more: "If more turns up",
  goes: "What is left",
  viewer: "A person decides how it ends.",
  unscripted: "Reading works without JavaScript; ending this task requires it.",
});

const count = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const isCount = (n) => Number.isSafeInteger(n) && n > 0;

/** Why it asks, as the head's tag: closed words and numbers, for every role. */
export function endTagText(f) {
  const used = Number.isSafeInteger(f?.try) ? f.try - 1 : null;
  if (f?.why === "follow-up-item-spend") return "At its limit";
  if (f?.full === true) return "At the most runs a task gets";
  if (f?.why === "follow-up-repeat" && typeof f.machine === "string") return "Its machine is gone";
  if (f?.why === "follow-up-repeat") return used > 0 ? `Nothing new in round ${used}` : "Nothing new";
  return used > 0 ? (used === 1 ? "Its 1 round is used" : `All ${used} rounds used`) : "No round is left";
}

/** The rounds, oldest first, what each went back for and what it cost, and what is left now. */
function roundsHtml({ rounds, left, f }) {
  const rows = rounds.map((r, i) => html`<li><time>Round ${String(i + 1)}</time><span><b>${cap(followUpProblemText({ cause: r.cause, checks: r.n, findings: r.n }))}</b> went back to pi.${isCount(r.micros) ? html` ${moneyHtml(r.micros)}` : null}</span></li>`);
  const same = f.why === "follow-up-repeat" && typeof f.machine !== "string";
  const now = html`<li class="wq-rounds__now"><time>Now</time><span><b>${same ? `The same ${left.replace(/^an? /, "")}` : cap(left)}.</b> ${same ? "pi stopped by itself." : "Nothing goes back by itself any more."}</span></li>`;
  return html`<ol class="wq-rounds">${rows}${now}</ol>`;
}
const cap = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** What each choice says: its line on the left, and on the right why, what pi does next and what comes of the rest. */
function endChoices({ cause, n, yours, risky, red, forge }) {
  const one = n === 1;
  const what = cause === "conflict" ? "conflict" : cause === "review" ? "finding" : "failed check";
  const only = cause === "conflict" ? "This conflict only" : !isCount(n) ? `What is left only` : one ? `This ${what} only` : `These ${count(n, what)} only`;
  const them = cause === "conflict" || one ? "it" : "them";
  const review = cause === "review";
  // A test only a person can do holds back no round and no merge a person makes (issue #1573), so it is said where it goes.
  const tests = isCount(yours) ? (yours === 1 ? "the open test for a person" : "each open test for a person") : null;
  const against = [risky ? "one of the findings is about security or safety" : null, red ? "its checks fail" : null].filter((why) => why !== null);
  return {
    last: {
      label: END_WORDS.last, note: only, why: "pi gets one more run, for what is left and nothing else.",
      rows: [[END_WORDS.next, cause === "conflict" ? "Brings the default branch in and resolves the conflict. The checks then run again." : `Fixes ${them} and leaves the rest of the change alone. ${review ? `One review then looks at ${them} alone.` : "The checks then run again."}`],
        [END_WORDS.more, review ? "It becomes an issue of its own and holds nothing back." : "Nothing goes back again: merging it or closing it is yours."]],
    },
    smaller: {
      label: END_WORDS.smaller, note: "Keep the part that is ready", why: "pi takes out what the rest hangs on, so that what stays can merge.",
      rows: [[END_WORDS.next, "Shows what stays and what goes before it changes anything, and then takes it out."], [END_WORDS.goes, "pi writes down what each part that goes would need later."]],
    },
    merge: {
      label: END_WORDS.merge, note: review ? (one ? "The finding becomes an issue" : "The findings become issues") : red ? "With its checks failing" : "As it is",
      why: against.length > 0 ? `pi-dispatch advises against it: ${against.join(", and ")}.` : "What is left does not have to hold the change back.",
      rows: [[END_WORDS.goes, review ? `pi-dispatch opens an issue for ${one ? "the finding" : "each finding"}${risky ? ", but not for one about security, which stays on this page" : ""}${tests === null ? "" : `, and one for ${tests}`}.` : `Its failed checks stay failed until someone fixes them.${tests === null ? "" : ` pi-dispatch opens an issue for ${tests}.`}`], ["You", `Merge it on ${forge}. pi-dispatch merges nothing for this.`]],
    },
  };
}

const optHtml = (value, i, { label, note }, { suggested, picked }) => html`<label class="wq-opt"><input class="sr" type="radio" name="choice" data-key="choice" value="${value}"${picked ? html` checked` : null}><span class="wq-key">${String(i + 1)}</span><span><b>${label}</b>${suggested ? html`<em>${END_WORDS.suggested}</em>` : null}<small>${note}</small></span></label>`;
const whyHtml = ({ label, why, rows }) => html`<div class="wq-why"><h3>${label}</h3><p>${why}</p><dl>${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl></div>`;

/** Why no round is offered, or no merge, each a sentence with the way on. */
const withheldText = ({ offered, limit }) => [
  offered.last === "follow-up-item-spend" ? `One more round could pass the ${limit ?? "amount"} this task may cost. Raise that under Follow-ups on its automation, and it goes on from there.` : offered.last === "item-limit" ? "It had the most runs one task ever gets, so no round is offered." : null,
  offered.merge === "conflict" ? "Its pull request does not merge into the default branch, so nobody can merge it as it is." : null,
].filter((text) => text !== null);

/**
 * The card's body. `task` holds `item`, the follow-ups' facts `f`, the `rounds` of its record, what its review `holds` by key, how many
 * things are left (`n`) and tests only a person can do (`yours`), whether its checks fail (`red`) or it conflicts, what it cost and its `forge`; `finish` is `{ lines, digest }` for an operator who may set them. `lead` says what
 * stopped, `fold` what the review found, and `acts` whether this console takes the answer.
 */
export function taskEndBody({ item, f, rounds, holds = {}, n, yours = null, red, conflict, spentMicros, creditMicros, limitText, forge, lead, detail, fold, finish, acts, viewer }) {
  const left = followUpProblemText({ cause: f.cause, checks: n, findings: n });
  const spent = followUpSpentText(f, spentMicros, creditMicros);
  const top = html`<p class="ny__lead">${lead}</p>${detail ? html`<p class="ny__s">${detail}</p>` : null}${roundsHtml({ rounds, left, f })}${spent === null ? null : html`<p class="wf-sys__l">It cost ${spent}.</p>`}${fold}`;
  if (!acts) return html`<div class="ny ny--full">${top}${viewer ? html`<p class="ny__s">${END_WORDS.viewer}</p>` : null}</div>`;
  const { offered, suggested } = taskEndsOffered({ why: f.why, full: f.full === true, conflict });
  const risky = Object.values(holds).some((what) => what === "security" || what === "safety");
  const words = endChoices({ cause: f.cause, n, yours, risky, red, forge });
  const keys = ["last", "smaller", "merge"].filter((key) => offered[key] === true);
  const own = offered.own === true;
  const pick = suggested ?? keys[0] ?? null;
  const withheld = withheldText({ offered, limit: limitText });
  const typed = own && finish !== null;
  // Close this task is the form's second button, with an answer of its own: Enter in the form is Send answer's.
  const close = ui.btn({ type: "submit", label: END_WORDS.close, name: "choice", value: "close", scripted: true });
  const form = html`<form class="act wq" data-action="task-end" autocomplete="off" data-slot-here>${ui.hiddenFields([["item", item], ...(typed ? [["was", finish.digest]] : [])])}
${keys.length === 0 && !typed ? null : html`<div class="wq-pair"><div class="wq-opts" role="radiogroup" aria-label="${END_WORDS.title}">${keys.map((key, i) => optHtml(key, i, words[key], { suggested: key === suggested, picked: key === pick }))}${typed ? optHtml("own", keys.length, { label: END_WORDS.own, note: END_WORDS.ownNote }, { suggested: false, picked: false }) : null}</div>
<div class="wq-whys" aria-live="polite">${keys.map((key) => whyHtml(words[key]))}${typed ? html`<div class="wq-why" data-with="own"><h3><label for="end-lines">${END_WORDS.ownTitle}</label></h3><textarea class="textarea" id="end-lines" name="lines" data-needed rows="${String(Math.min(10, Math.max(4, finish.lines.length + 1)))}" maxlength="${String(FINISH_LINES_MAX * (FINISH_LINE_CHARS + 8))}" placeholder="${END_WORDS.ownBox}">${linesOf(finish.lines.join("\n"))}</textarea><p class="wf-hint">${END_WORDS.ownDoes}</p></div>` : null}</div></div>`}
<div class="ny__acts">${keys.length === 0 && !typed ? null : ui.btn({ type: "submit", kind: ["answer"], icon: "comment", label: SET_WORDS.sendOne, scripted: true })}${close}<span class="ny__after">${END_WORDS.once} ${END_WORDS.closeDoes}</span></div><noscript><p>${END_WORDS.unscripted}</p></noscript></form>`;
  return html`<div class="ny ny--full">${top}${withheld.map((text) => html`<p class="ny__s">${text}</p>`)}${form}</div>`;
}

/** What a person chose, as the pages and the audit name it: the choice's own label. */
export const endChoiceText = (choice) => ({ last: END_WORDS.last, smaller: END_WORDS.smaller, own: "A finish line of your own", merge: END_WORDS.merge, close: END_WORDS.close })[choice] ?? null;
export const isEndRound = (choice) => TASK_END_ROUNDS.includes(choice);
