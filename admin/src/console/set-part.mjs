/**
 * A change that spans repositories, drawn (issue #1319, the WorkTasksCalm card's one card for it): its words and its line for each part, shared by
 * the Tasks board, a task's page and Projects. `work-set-view.mjs` says how it stands. Every role reads the same: references, numbers and closed words.
 */
import { MERGE_GATE_REASON_WORDS, MERGE_PART_WORDS } from "../merge-gate-view.mjs";
import { listed, shortRef } from "../words.mjs";
import { html } from "./html.mjs";
import { count, plural } from "./panels/common.mjs";

export const SET_WORDS = Object.freeze({
  taskTitle: "The change it is part of",
  unread: "The changes across repositories could not be read, so tasks that belong together stand apart here. The next refresh tries again.",
  why: Object.freeze({
    "too-many": "It has more than 8 parts, so nothing holds them together",
    "too-many-repositories": "It has parts in more than 5 repositories, so nothing holds them together",
    outside: "A part is in a repository its project does not hold, so nothing holds them together",
    cycle: "Its parts wait for each other, so they have no order to merge in",
    "parent-closed": "The item it belongs to is closed, so a person says what still merges",
    "part-closed": "A part was closed without a merge, so a person says whether the rest goes without it",
  }),
});

const refOf = (p) => (p.ref === null ? `task ${p.n === null ? "of its plan" : count(p.n)}` : shortRef(p.ref));
const repoOf = (r) => shortRef(r).replace(/[#!][0-9]+$/, "");
/** Its repositories in merge order, each once. */
export const setRepos = (set) => [...new Set(set.parts.filter((p) => p.ref !== null).map((p) => repoOf(p.ref)))];
const over = (p) => p.word === "merged" || p.word === "closed";

/** How it stands, as one sentence without its point, with its tone: what stopped it, why it can't merge as one, what merges next, or how many are ready. */
export function setSay(set, { operator = false } = {}) {
  const left = set.parts.filter((p) => !over(p));
  const order = left.map(refOf);
  if (set.why === "too-many") return { tone: "attention", icon: "attention", text: SET_WORDS.why[set.why] };
  if (set.parts.every((p) => p.word === "merged")) return { tone: "ok", icon: "done", text: `All ${count(set.parts.length)} parts merged` };
  if (left.length === 0) return { tone: "idle", icon: "done", text: "Every part is over, and not every one merged" };
  if (set.state === "partly") {
    const merged = set.stopped?.merged?.length > 0 ? listed(set.stopped.merged.map(shortRef)) : "A part";
    const why = MERGE_GATE_REASON_WORDS[set.stopped?.reason];
    return { tone: "failed", icon: "attention", text: `${merged} merged, and ${set.stopped?.ref ? shortRef(set.stopped.ref) : "a later part"} did not${why === undefined ? "" : ` (${why.charAt(0).toLowerCase()}${why.slice(1)})`}. What is left is ${operator ? "yours" : "a person's"}: ${listed(order)}` };
  }
  if (set.why !== null) return { tone: "attention", icon: "attention", text: SET_WORDS.why[set.why] };
  if (set.all && set.byGate) return { tone: "running", icon: "pr", text: `Every part is ready. They merge in this order: ${order.join(", then ")}` };
  if (set.all) return { tone: "ok", icon: "pr", text: `Every part is ready. ${operator ? "Merge them" : "A person merges them"} in this order: ${order.join(", then ")}` };
  // Its pull request was closed and its task stays open: no part goes on until it has one again, or the task closes too.
  const shut = set.parts.filter((p) => p.word === "closed").map(refOf);
  if (shut.length > 0) return { tone: "attention", icon: "attention", text: `The pull request of ${listed(shut)} was closed without a merge, so nothing of it merges by itself` };
  const first = order[0];
  return { tone: "attention", icon: "pr", text: `${count(set.ready)} of ${count(set.parts.length)} parts ready. ${first} merges first${order.length > 1 ? `, then ${listed(order.slice(1))}` : ""}` };
}

/** One part's words: its pull request and how it stands. Who merges a ready one is what the set's own sentence says. */
export const partSay = (p) => [p.pr === null ? null : `PR ${/^(?:gitlab|azure):/.test(p.ref ?? "") ? "!" : "#"}${p.pr}`, p.word === "person" ? MERGE_PART_WORDS.ready : MERGE_PART_WORDS[p.word]].filter((w) => w !== null).join(" · ");
/** A line for each part, in the order they merge. `hrefOf(item)` where a task opens, or null for none; `own` the task whose page this is; `asks` the parts that need a person for something of their own. */
export function setParts(set, { hrefOf = () => null, own = null, asks = [], operator = false } = {}) {
  return html`<ul class="tk__parts">${set.parts.map((p) => {
    const href = p.ref === null || p.ref.toLowerCase() === own?.toLowerCase() ? null : hrefOf(p.ref.toLowerCase());
    return html`<li>${href === null ? html`<span class="tk__ref">${refOf(p)}</span>` : html`<a class="tk__ref" href="${href}">${refOf(p)}</a>`}<span>${partSay(p)}${p.ref !== null && asks.includes(p.ref.toLowerCase()) ? ` · ${operator ? "needs you" : "needs a person"}` : null}</span></li>`;
  })}</ul>`;
}
/** What its parts cost, `{ micros, whole }`: `whole` false where a part's spend is not known. Null where none is. */
export function setSpent(set) {
  const known = set.parts.filter((p) => p.spentMicros !== null);
  return known.length === 0 ? null : { micros: known.reduce((sum, p) => sum + p.spentMicros, 0), whole: known.length === set.parts.length };
}
/** `One change in api and web`, for every role. */
export const setName = (set) => { const repos = setRepos(set); return repos.length === 0 ? "One change" : `One change in ${repos.length > 3 ? plural(repos.length, "repository", "repositories") : listed(repos)}`; };
