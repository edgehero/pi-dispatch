/**
 * What the form of an answer says and asks where the question is a folder's task's (issue #1474, the WorkNeedsYou card): where pi goes on, and that
 * nothing is posted. The two ticks are drawn as what a person may change, never as what has to be read first: without a press pi goes on from what it
 * changed so far, which is what a caller that knows neither (`pi-dispatch chat`) gets too.
 */
import { changeSetAside } from "@edgehero/pi-dispatch/folder-tasks";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";

/** Whether request `p` is a task's on a folder: its question lives on its own record alone. */
export const inFolder = (p) => p?.kind === "local";

export const FOLDER_ASK_WORDS = Object.freeze({
  start: "Where a new run starts",
  startNow: "from what pi changed so far",
  fromFolder: "Start from the folder as it is, without what pi changed so far",
  fromEarlier: (n) => `Start from what run ${n} changed, which was left out before`,
  uncommitted: "Copy the folder's uncommitted work in too",
  startDoes: "A new run works on a new copy of the folder's last commit. The folder itself is not changed.",
  startWaits: "Only where the sandbox that waits closes first: until then pi goes on in it, as it stands.",
  startFolder: "from the folder as it is",
  startLater: "from what this run changed, or the folder where it changed nothing",
  earlierLater: (n) => `What run ${n} changed was left out, and can be picked again once the sandbox has closed.`,
  fresh: "Opens a preview first. One more run goes on with your answer, with what pi changed so far.",
  freshFolder: "Opens a preview first. One more run goes on with your answer, on a new copy of the folder.",
  freshYes: "One more run goes on with your yes.",
  freshNo: "One more run goes on with your no.",
  own: "Your answer, for pi alone: it is posted nowhere",
  settles: "It is posted nowhere: report it here.",
  goes: "goes to pi and to operators, and is posted nowhere",
  again: "Send it again",
  againSays: "Your answer is kept. Send it again as it was, or give another below.",
});

/** Whether this page knows that the run that asked left no change to go on from: its task was read, its run is over and nothing of it is kept, or only what an earlier one changed and a person left out. */
export const nothingSoFar = (view) => { const task = view.data?.folderTask?.task ?? null; return task !== null && task.run.state === "ended" && (task.change === null || changeSetAside(task)); };

/** The two ticks, folded: `task` where its page read it (`folderTask`), whose own choice about uncommitted work stands. `waits` whether the sandbox that asked still does. */
export function startFold(view, waits) {
  const uncommitted = view.data?.folderTask?.task?.uncommitted === true;
  const none = nothingSoFar(view);
  const task = view.data?.folderTask?.task ?? null;
  // While its sandbox waits, what this run changed is not known yet, and a change that is here is an earlier run's.
  const later = task !== null && task.run.state !== "ended";
  const tick = !none ? ["fromFolder", FOLDER_ASK_WORDS.fromFolder] : task.change !== null ? ["fromEarlier", FOLDER_ASK_WORDS.fromEarlier(task.change.n)] : null;
  return html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${FOLDER_ASK_WORDS.start}</b><span>${none ? FOLDER_ASK_WORDS.startFolder : later ? FOLDER_ASK_WORDS.startLater : FOLDER_ASK_WORDS.startNow}${uncommitted ? ", with your uncommitted work" : null}</span></summary><div class="wf-fold__b wf-stack">${tick === null ? null : html`<label class="wf-check"><input type="checkbox" name="${tick[0]}"> ${tick[1]}</label>`}<label class="wf-check"><input type="checkbox" name="uncommitted"${uncommitted ? html` checked` : null}> ${FOLDER_ASK_WORDS.uncommitted}</label><p class="wf-hint">${waits ? `${FOLDER_ASK_WORDS.startWaits} ` : null}${FOLDER_ASK_WORDS.startDoes}${later && changeSetAside(task) ? ` ${FOLDER_ASK_WORDS.earlierLater(task.change.n)}` : null}</p></div></details>`;
}
