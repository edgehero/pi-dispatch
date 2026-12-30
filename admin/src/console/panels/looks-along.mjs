/**
 * What someone who looks along is told of the people here (issue #1734, the WorkViewerCalm card, `REQ-CONSOLE-SECURITY` (l)): the names of
 * those who can answer, and who invited them. A name and nothing else: no role, no address, no sign-in, and never of another viewer.
 * `view.data.answerers` is read for a viewer's page alone (`answerers` in `cli.mjs`); without it each sentence says "a person", as it did.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { dayText } from "../when.mjs";
import { wfCard } from "./frame.mjs";

/** How many names a sentence holds before it counts the rest. */
const NAMED = 3;
export const LOOK_WORDS = Object.freeze({
  title: "You look along",
  see: "You see where work is",
  seeSmall: "its state, its time and what it cost",
  not: "You do not see what it says",
  notSmall: "a title, a question, or what pi wrote",
  nothing: "you have nothing to do",
  lane: "Waits",
});

/** The people who can answer, by name; none for an operator, for an agent's token, and where they could not be read. */
export function answerersOf(view) {
  const names = view?.role === "viewer" ? view.data?.answerers?.answer : null;
  return Array.isArray(names) ? names.filter((name) => typeof name === "string" && name !== "") : [];
}
const joined = (names, word) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${word} ${names.at(-1)}`);
const shortList = (names) => (names.length <= NAMED ? names : [...names.slice(0, NAMED - 1), `${names.length - NAMED + 1} others`]);
/** "ops or sam", for whom to ask or wait for; "a person" where nobody can be named. */
export const anyAnswerer = (view) => joined(shortList(answerersOf(view)), "or") || "a person";
/** "ops and sam", for whom something is; null where nobody can be named. */
export const allAnswerers = (view) => joined(shortList(answerersOf(view)), "and") || null;

/** `p-wvwc-may`: what they see, what they don't, and whom to ask for more. A viewer's alone. */
export function homeLooks(view) {
  if (view?.role !== "viewer") return html``;
  const W = LOOK_WORDS;
  const known = answerersOf(view).length > 0;
  const own = view.data?.answerers?.by ?? null;
  const mine = own !== null && typeof view.name === "string" && Object.hasOwn(own, view.name) ? own[view.name] : null;
  const invited = typeof mine?.by !== "string" ? null : `${mine.by} invited you${Number.isFinite(mine.at) ? ` on ${dayText(mine.at, view.now)}` : ""}`;
  return wfCard({ title: W.title, body: ui.lineList([
    { mark: ui.icon("eye", { size: "sm" }), title: W.see, small: W.seeSmall },
    { mark: ui.icon("info", { size: "sm" }), title: W.not, small: W.notSmall },
    { mark: ui.icon("comment", { size: "sm" }), title: `To do more, ask ${known ? anyAnswerer(view) : "whoever runs this console"}`, small: invited },
  ], { say: true }) });
}
