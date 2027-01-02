import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// The design's rules, by the words each begins with, in the order of design/system/README.md. A merge on 29 Dec 2026
// (8678703af) took the file of one side and rules 23 and 24 of the other were gone from main, with every check green. So
// the rules stand here a second time, and one that is only in one of the two places fails. The words after a rule's
// title may change without this list: it says that a rule is there, not how it is put.
//
// This file imports nothing but node, because the check "pins are exact" of pi-upgrade-check.yml runs it by itself, with
// nothing installed, on every pull request. The whole suite runs there only for a release (.github/scripts/long-checks.mjs).
const README = readFileSync(new URL("../../design/system/README.md", import.meta.url), "utf8");

const DESIGN_RULES = Object.freeze({
  "Building a page from its card": [
    "The card is the contract",
    "Only `components/bundle.css` and the shell's parts",
    "Every page in the one shell",
    "Light and dark",
    "Proof in the pull request",
    "A ledger",
    "No feature lost",
    "The old page goes",
  ],
  "A calm page": [
    "One page answers one question.",
    "It fits",
    "A fact stands once",
    "One thing is one line",
    "What is fine says nothing.",
    "Text has a purpose.",
    "The more it needs you, the more it says.",
    "Nothing is lost, and it keeps its name.",
    "What there is, is in sight.",
    "A line that opens has an arrow.",
    "What changes has a story.",
    "A card draws the page first",
    "A task says when it is done.",
    "Nothing changes without its preview.",
    "No page is left out.",
    "A goal ends in two steps, each with its day",
    "A route has no dead end",
    "What waits says for what, until when, and what it costs",
    "Someone who looks along gets a page, not a page with holes",
    "A To do can be done from where it stands",
    "You can say no to a To do, and pi looks first",
    "How full a plan is comes from its provider, with the time",
    "A full limit stops only its own models, and the credit goes first",
    "A sign-in that ends is said before it ends, and one button renews it",
    "Setting up is one question at a time, and a new machine is one line",
    "A model brings its agent",
    "A part has a headline and at most 25 words",
    "A To do ends where its last step ends",
    "What a button opens stands under its line, with room",
    "A bound that gets in the way has a switch, which says what it lets out",
    "What a chart leaves out, it counts, and each kind of work has its place",
    "One box takes whatever you have for pi, and what is still to come keeps its place",
    "Who looks first is one setting, and an answer shows where it was found",
  ],
});

/** The titles of the numbered rules under one heading, each with the number it has there. */
function designRules(readme, heading) {
  const [, section] = readme.split(`\n## ${heading}\n`);
  assert.ok(section, `design/system/README.md has its part ${heading}`);
  return [...section.split(/\n#{2,3} /)[0].matchAll(/^(\d+)\. \*\*(.+?)\*\*/gm)].map(([, number, title]) => ({ number: Number(number), title }));
}

const gone = (readme, heading) => {
  const titles = designRules(readme, heading).map((rule) => rule.title);
  return DESIGN_RULES[heading].filter((title) => !titles.includes(title));
};

for (const heading of Object.keys(DESIGN_RULES)) {
  test(`no rule of the design is lost: ${heading}`, () => {
    const lost = gone(README, heading);
    assert.deepEqual(lost, [], `design/system/README.md lost ${lost.map((title) => `"${title}"`).join(", ")}. If a merge took it out, put it back as it was (git log -p -- design/system/README.md). A rule leaves DESIGN_RULES only when the owner takes it back`);
    const found = designRules(README, heading);
    assert.deepEqual(found.map((rule) => rule.title), DESIGN_RULES[heading], "a new rule, or a new title or place, goes into DESIGN_RULES in the same pull request");
    assert.deepEqual(found.map((rule) => rule.number), found.map((_, i) => i + 1), "the rules count up from 1, because cards and issues name a rule by its number");
    // each rule by itself: the check names the one that is taken out
    for (const [i, title] of DESIGN_RULES[heading].entries())
      assert.deepEqual(gone(README.split("\n").filter((line) => !line.startsWith(`${i + 1}. **${title}**`)).join("\n"), heading), [title]);
  });
}

// The same merge set the heading back to twelve while the table under it had thirteen.
test("the heading of the routes says how many routes the table has", () => {
  const [, words, table] = README.match(/\n### (\w+) routes through the pages\n[\s\S]*?<!-- routes:start[^\n]*\n([\s\S]*?)<!-- routes:end -->/);
  const count = table.match(/^\| \*\*/gm).length;
  const names = ["Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen", "Twenty"];
  assert.equal(words, names[count - 10], `the table has ${count} routes`);
});
