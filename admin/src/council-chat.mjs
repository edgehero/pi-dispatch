/**
 * The fleet chat's acts on a project's council (issue #1242, `REQ-FLEET-CHAT`, the WorkAssistant card). What it may decide and
 * the decision notes it drafts for a person's Confirm; narrowing it does alone, in an act that can do nothing else. Each is
 * worked out here when the tool is called, by the planner its confirm runs again, so a draft that would be refused is refused to
 * the model in words, and never becomes a card that fails when the person presses it.
 *
 * A CARD'S WORDS ARE THE CONSOLE'S. They come from the projects file and from what the tool was given. The drafted notes are
 * on their card in full, because a person is asked to make them their own; what the file held before is not, nor is it in anything
 * the model is answered.
 */
import * as nodeFs from "node:fs";
import { councilBack, planCouncilMandate, planCouncilNarrow, planCouncilNotes } from "./council-plans.mjs";
import { COUNCIL_KINDS, COUNCIL_MODE_WORDS, councilChangeLines, councilIdleLines } from "./council-words.mjs";

const PLANS = Object.freeze({ "council-mandate": planCouncilMandate, "council-narrow": planCouncilNarrow, "council-notes": planCouncilNotes });
export const COUNCIL_CHAT_ACTIONS = Object.freeze(Object.keys(PLANS));
const FLOOR = "security, and money over a cap: no tool adds those";

const when = (c) => `the next request. ${c.mode === "off" ? "It is off, so nothing changes until a person turns it on" : c.mode === "decide" ? "It is set to decide: while its switch on the project's page is on, it settles by itself what it may" : `It is in ${COUNCIL_MODE_WORDS[c.mode]?.[0].toLowerCase() ?? c.mode}, so you still decide each one`}`;
const kinds = (words) => words.map((word) => COUNCIL_KINDS.find((kind) => kind.word === word)).filter(Boolean).map((kind) => `${kind.label}: ${kind.what}`).join("; ");
const wordsOf = (changes, how) => changes.filter((c) => c.field.startsWith("mandate") && c.how === how).flatMap((c) => c.words ?? []);

/** The rows of a card, each `[name, text]`, and the line beside its button. */
function cardOf(action, { project, after, changes, effects, noStart, quiet }) {
  const writes = (what) => ["Writes", `${project}'s ${what}, as ${action}, with your name`];
  if (action === "council-notes") return { title: `Your decision notes for ${project}`, rows: [["Says", after.notes], ["Read by", "each member's provider, with every request from the next one"], writes("council")], foot: "They are yours once you confirm them." };
  const [adds, drops] = [wordsOf(changes, "widens"), wordsOf(changes, "narrows")];
  const rest = changes.filter((c) => !c.field.startsWith("mandate"));
  return {
    title: adds.length > 0 ? `Let ${project}'s council decide more` : `Let ${project}'s council decide less`,
    rows: [...(adds.length > 0 ? [["Adds", kinds(adds)]] : []), ...(drops.length > 0 ? [["Takes out", kinds(drops)]] : []), ...(rest.length > 0 ? [["Changes", councilChangeLines({ changes: rest }).join("; ")]] : []), ["From", when(after)], ...effects.map((line) => ["Also", line]), ...[...(noStart === null ? [] : [noStart]), ...councilIdleLines(after)].map((line) => ["Still", line]), ["Never", FLOOR], writes("mandate")],
    foot: adds.length > 0 ? "Widening waits for you." : quiet ? "It only sends you more." : "It only sends you more, and waits for you because of what else it does.",
  };
}

/** One of the three acts as the chat may propose it: `{ card, quiet }`, `quiet` where it may be made at once, or `{ refusal }` for the model. */
export function councilProposal(action, body, { paths, env, fs = nodeFs, live = null }) {
  const got = PLANS[action]({ params: body, paths, env, fs, live });
  if (got.refusal) return { refusal: got.refusal };
  if (got.unchanged) return { refusal: `${got.unchanged}, so there is nothing to confirm` };
  return { card: cardOf(action, got.plan), quiet: got.plan.quiet };
}

/**
 * What a narrowing the chat made did, in the page's words, and the act that puts it back, which widens and so opens a preview. The console
 * keeps that act's body under the call that made the change (`chat-service.mjs`), and only that body opens (`council-undo`).
 */
export function councilNarrowed(plan) {
  const said = councilChangeLines(plan).map((line) => `${line.charAt(0).toLowerCase()}${line.slice(1)}`).join("; ");
  const back = councilBack(plan);
  if (back === null) return { said: [`${plan.project}'s council: ${said}`], undo: null };
  return { said: [`${plan.project}'s council: ${said}`], undo: { action: "council-undo", body: back, note: "Undo widens it again, so it opens a preview." } };
}
