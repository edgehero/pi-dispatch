/**
 * No to a To do (issue #1745, `REQ-QUESTION-LIFECYCLE` "A To do"): the ways a person sends pi on without doing the work, in words. One place, so that the
 * form, its preview, the task's story, the chat's card and what stands in a banner all say the same of one answer.
 *
 * `todoWayLine` and `todoReportText` (question-todo.mjs) are what pi reads; nothing here reaches it.
 */
import { closedSiteTrusted } from "@edgehero/pi-dispatch/closed-sites";
import { todoWay } from "@edgehero/pi-dispatch/question-todo";

/** The ways as the form lists them, after I don't agree: `[outcome, label, what it leads to]`. `who` is pi, or an always-on automation's name. */
export const todoWays = (who = "pi") => [
  ["lookup", "Look it up itself", `You let ${who} read a site.`],
  ["self", "Do it itself", "If it lacks something, it asks for that, and not for your work."],
  ["another", "Do it another way", "In your words."],
  ["leave", "Leave it out", `It is not needed. ${who} goes on without it, and says so where it reports its work.`],
  ["cannot", "I can't do it", `${who} looks for somebody or something else.`],
];

/** What stands beside such an answer once it was sent. */
export const TODO_WAY_WORDS = Object.freeze({
  shut: "Close the site again",
  looks: "Then pi goes on, without you. If what it needs is not on that site, it says what it read there, and only then asks you again.",
  goes: "Then pi goes on, without you. It can't ask for the same again unless it says what changed.",
});

/** What each way is kept as where a person says to do it every time: a start they can change, since a rule is their own words. */
export const TODO_RULES = Object.freeze({
  lookup: "Look on a site before you ask a person to write to somebody. If it is closed to you, ask for the site.",
  self: "Do such work yourself before you ask a person for it. If you lack something, ask for that.",
  another: "",
  leave: "Leave such work out, and say where you report your work that you did.",
  cannot: "",
});

/** A report's first line in its preview. `what` names the To do ("the To do on web#556"), `who` whom it is told. */
export function todoReportTitle(outcome, what, who = "pi") {
  if (!todoWay(outcome)) return outcome === "done" ? `Report ${what} as done` : `Report that ${what} cannot be done`;
  return { lookup: `Let ${who} look it up itself, in place of ${what}`, self: `Let ${who} do it itself, in place of ${what}`, another: `Let ${who} do it another way than ${what}`, leave: `Let ${who} leave out ${what}` }[outcome];
}

/** The most To dos one press lets pi look again for (issue #1872). */
export const LOOK_MAX = 20;

/** The way out of the preview of Done: it may simply not be done yet (issue #1872). */
export const TODO_NOT_YET = "Not yet";

/**
 * The steps nobody ticked, as the preview of Done asks about them (issue #1872), or nothing: a tick tells pi nothing and is no condition, so a report with a step open is
 * taken, and the person is asked once. `words` is whether whoever reads it may read what the step says.
 */
export function openStepsLines({ report, open = [] }, { words = true } = {}) {
  if (report?.outcome !== "done" || open.length === 0) return [];
  const [first] = open;
  return [open.length === 1 ? `Step ${first.n} has no tick yet${words ? `: ${first.words.replace(/[.\s]+$/, "")}` : ""}. Is it done as well?` : `${open.length} steps have no tick yet: ${open.map((step) => step.n).join(", ")}. Are they done as well?`];
}

/** The same once it was confirmed, for the banner. */
export function todoReportDone(outcome, what, who = "pi") {
  if (!todoWay(outcome)) return `Reported ${what} as ${outcome === "done" ? "done" : "something that cannot be done"}`;
  return { lookup: `Told ${who} to look it up itself, in place of ${what}`, self: `Told ${who} to do it itself, in place of ${what}`, another: `Told ${who} to do it another way than ${what}`, leave: `Told ${who} to leave out ${what}` }[outcome];
}

/**
 * What a preview says of one that sends pi on: that nobody has to do the work, and that it can't come back as it was. `held` false for an always-on
 * automation, which nothing holds to the last: it reads your answer and is not refused a question like it.
 */
export const todoWayLines = (outcome, { held = true } = {}) => (todoWay(outcome) ? [held ? "This To do ends: nobody has to do it, and pi can't ask for the same again unless it says what changed." : "This To do ends: nobody has to do it."] : []);

const PLACES = Object.freeze({ comment: "the comment that started the run", answer: "an answer to an earlier To do", issue: "the issue" });
/**
 * Where pi had a site's name from, `{ words, stranger }`, the words a sentence and `small` a few for beside its box. A STRANGER'S IS EVERY ONE THAT IS NOT KNOWN TO BE
 * SAFE (`closedSiteTrusted`), also where it is not known whether who wrote it may write here.
 */
export function siteFrom(site, typed = false) {
  if (typed) return { words: "You wrote it yourself", small: null, stranger: false };
  // Known by its package and not by who wrote it (issue #1872, `tool-hosts.mjs`).
  if (site.tool !== undefined) return { words: `${site.tool.package}, which your jobs load, searches the web there`, small: "its own search", stranger: false, tool: true };
  const from = site.from ?? null;
  const stranger = !closedSiteTrusted(site);
  if (from === null) return { words: "Where pi has it from is not known: look at the name before you open it", small: "where pi has it from is not known", stranger };
  if (from.kind === "file") return { words: `It stands in ${from.path}, line ${from.line}, a file of the repository`, small: null, stranger };
  const by = typeof from.by === "string" ? from.by : null;
  // On a person's own account theirs is this one too, so it says whose account it is and leaves the rest to them.
  if (from.self === true) return { words: `It stands in the issue, written by ${by ?? "the"}${by === null ? " account pi works with" : ", the account pi works with"}. pi may have copied it`, small: `named by ${by ?? "the account pi works with"}${by === null ? "" : ", the account pi works with"}`, stranger };
  const may = !stranger ? "" : from.writes === false ? ", who can't write to this repository" : by === null ? ", by someone whose rights here are not known" : ". Their rights here are not known";
  return { words: `It stands in ${PLACES[from.kind]}${by === null ? "" : `, written by ${by}`}${may}`, small: stranger ? `named by ${by ?? "someone"}${from.writes === false ? ", who can't write here" : ", whose rights here are not known"}` : null, stranger };
}
