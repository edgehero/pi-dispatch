/**
 * What the starters pages say of each starter that comes with pi-dispatch (issue #1792, the WorkStartersCalm and WorkStarterCalm cards): one line on
 * what it does, and one for each of its parts. A starter's own `summary` and `does` are written for its README, where a paragraph may stand; and a
 * word changed there is a newer copy for everyone who applied it, so the short ones live here. `console-starters.test.mjs` holds this to the starters
 * that are shipped, part by part. One from outside has none of these: its own summary stands, and each part says which skill it runs.
 */
import { html } from "../html.mjs";
import { cronWords } from "./automation.mjs";

const starter = (icon, kind, says, lead, folder, parts) => Object.freeze({ icon, kind, says, lead, folder, parts: Object.freeze(parts) });
/** The kinds Add one is filtered by. */
export const STARTER_KINDS = Object.freeze([["code", "Code"], ["docs", "Docs and answers"], ["text", "Writing and reading"]]);
export const STARTER_CARDS = Object.freeze({
  "dev-team": starter("eye", "code", "Fixes issues, and gives each pull request its first review", "For a team that reviews every change.", "a clone of the repository, for the night", {
    fix: "pi fixes it in a pull request", comment: "pi answers, or makes one small change", review: "pi gives it a first review", "address-review": "pi makes them, and replies to each",
    tidy: "pi tidies the folder, on a branch", "learn-rules": "pi turns repeated remarks into rules", sort: "pi gives each new issue a label", page: "a page with what it did, and what waits",
  }),
  "dev-light": starter("bolt", "code", "Fixes issues, answers @pi and tidies at night", "The small jobs of one repository.", "a clone of the repository, for the night", {
    fix: "pi fixes it in a pull request", comment: "pi answers, or makes one small change", tidy: "pi tidies the folder, on a branch",
  }),
  maintenance: starter("box", "code", "Dependencies, CI and release notes, in one issue each", "What a repository needs to stay healthy.", null, {
    "upgrade-notes": "pi says what a bot's upgrade changes here", "upgrade-fix": "pi makes it pass, on the bot's branch", "ci-triage": "pi sorts what fails, if main was red for a day",
    "cve-triage": "pi looks for known vulnerabilities", "release-notes": "pi drafts the release notes", page: "a page of upgrades, CI and vulnerabilities", health: "is main green, is a security issue open. No model",
  }),
  docs: starter("folder", "docs", "Corrects the docs after each day's changes", "The docs follow the code.", "a clone of the repository", {
    "docs-sweep": "pi corrects what the day made wrong, on a branch", "docs-impact": "pi names the pages it makes wrong", "docs-audit": "pi reports broken links and stale pages", "docs-nightly": "pi corrects what a day's commits made wrong, as a draft", page: "a page of what it found, and what waits",
  }),
  support: starter("comment", "docs", "Answers labelled questions, and says where it read it", "Questions people ask on your repository.", null, {
    answer: "pi answers it, or hands it back to you", "faq-gaps": "pi lists what people ask and the docs don't say", page: "a page of what was answered, and what waits",
  }),
  marketing: starter("edit", "text", "Posts and a newsletter in your voice. You send them", "Drafts from what you already have.", "a git repository with brand/voice.md, brand/channels.md and facts.md", {
    repurpose: "pi turns what is in inbox/ into drafts", "release-post": "pi drafts a post about what shipped", newsletter: "pi drafts the newsletter, on the first of the month", "draft-post": "pi drafts the post in a pull request", page: "a page of the drafts that wait for you",
  }),
  sales: starter("audit", "text", "Call notes become drafts. You send them", "After a call, the follow-up is ready to read.", "a private git repository with facts.md and leads/", {
    "follow-up": "pi drafts a follow-up for new notes in calls/", pipeline: "pi sums up the leads, and names the quiet ones", "account-notes": "pi writes account notes, each line with its source", page: "a page of this week's follow-ups",
  }),
  research: starter("search", "text", "Ten things worth reading, each morning", "New items from the sources you chose.", "a git repository with sources.md and interests.md", {
    digest: "pi picks the ten that fit your interests", "deep-dive": "pi researches the question", page: "a page that points at today's ten",
  }),
  "founder-weekly": starter("flag", "text", "One page each Monday: what moved, and what is stuck", "The state of things, once a week.", "a git repository with your notes and drafts", {
    weekly: "pi writes one page, with three decisions", page: "a page that says when it is ready",
  }),
});
/** What a starter's always-on page is called where one is offered by itself (New always-on automation), and what stands on it. */
export const STARTER_BOARDS = Object.freeze({
  "dev-team": ["A triage board", "what pi did today, and what waits"],
  docs: ["A docs steward", "which docs are behind"],
  marketing: ["An editor", "the drafts that wait for you"],
  sales: ["A desk for leads", "who to write to today"],
  support: ["A support desk", "what was answered, and what waits"],
  maintenance: ["A watch on upkeep", "upgrades, CI and vulnerabilities"],
  research: ["A reading list", "today's ten"],
  "founder-weekly": ["A weekly page", "when the page of Monday is ready"],
});
export const starterCard = (name) => (typeof name === "string" && Object.hasOwn(STARTER_CARDS, name) ? STARTER_CARDS[name] : null);

/** What a part does once it starts: its own line for one that comes with pi-dispatch, else the skill it runs. */
export const partDoes = (name, key, flow) => {
  const own = starterCard(name)?.parts;
  return own && Object.hasOwn(own, key) ? own[key] : html`pi runs its skill <code>${flow}</code>`;
};
/** What the page a starter keeps is of. */
export const pageDoes = (name) => starterCard(name)?.parts.page ?? "a page it keeps";

const all = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`);
/** What starts a part, as the title of its line. */
export function partStarts(on) {
  switch (on?.type) {
    // A viewer's copy of a plan names no label and no phrase (`viewerPlanOf`).
    case "label": return `An issue gets ${all([...(on.any ?? []), ...(on.all ?? [])]) || "its label"}`;
    case "comment": return typeof on.phrase === "string" ? `A comment says ${on.phrase}` : "A comment asks for it";
    case "pull_request": {
      const acts = Array.isArray(on.action) ? on.action : [];
      if (acts.length === 1 && acts[0] === "review_submitted") return (on.reviewState ?? []).join() === "changes_requested" ? "Someone asks for changes" : "A review is given";
      if (acts.length === 0) return "A pull request changes";
      return acts.includes("opened") ? "A pull request opens" : `A pull request is ${all(acts.map((a) => a.replace(/_/g, " ")))}`;
    }
    case "cron": return cronWords(on.pattern)?.replace(/ on its machine's clock$/, "") ?? hourly(on.pattern) ?? `On the schedule ${on.pattern}`;
    case "watch": return "A target is off";
    default: return "It starts by a rule of its own";
  }
}
/** "Each hour on weekdays, 9 to 18": the one shape of a schedule by the hour that a starter has. */
function hourly(pattern) {
  const m = /^\d{1,2} (\d{1,2})-(\d{1,2}) \* \* (\*|1-5)$/.exec(String(pattern));
  return m === null ? null : `Each hour${m[3] === "*" ? "" : " on weekdays"}, ${m[1]} to ${m[2]}`;
}
