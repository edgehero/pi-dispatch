import assert from "node:assert/strict";
import { test } from "node:test";
import { countCouncilRecord } from "../src/council-settings-view.mjs";
import { councilAdvice, councilBeside, councilWhy, labelsOf, sayNoText, setAnswerText } from "../src/console/council-part.mjs";
import { agentCouncil, councilKindOf } from "../src/council-view.mjs";
import { CONVENTION, COUNCIL_NOW, drawCouncil, PRODUCT } from "./helpers/council-goldens.mjs";
import { answeredSet, COUNCIL_SET, COUNCIL_SET_DRAW, setRecord, SET_SETTLED, SET_SPLIT, SET_WORDS_ONE, SET_WOULD } from "./helpers/council-set-goldens.mjs";

// A council of a set of questions (issues #1241 and #1566): what its page, its list and the form that answers the set say of each question, and to whom.

const text = (html) => String(html).replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").replace(/ ([:;,.])/g, "$1");
const said = (html, id) => text(new RegExp(`<section id="${id}" data-panel>(.*?)</section>`, "s").exec(html)?.[1] ?? "");
const AGREE = [["per-key", "refuse", "launch"], ["per-key", "refuse", "launch"], ["per-key", "refuse", "launch"]];

test("a set's page says each member's vote on each question, the reasons under its question, and which question the set fell short on", async () => {
  const html = await COUNCIL_SET_DRAW["council-set.operator"]();
  const votes = said(html, "p-wco-votes");
  for (const words of ["Member Limit At the limit Start Cost", "maintainer gpt-5.2 Per API key likely Queue the export likely With the billing launch likely $0.024", "round 1: Per account, likely", "Question 2, At the limit risk: Refuse and say when the council · likely A queue hides that the limit was reached.", "Question 3, Start"]) assert.ok(votes.includes(words), `${words} in ${votes}`);
  assert.ok(said(html, "p-wco-count").includes("Not all agree question 1: 3 of 3 chose Per API key; question 2: 2 of 3 chose Refuse and say when; the maintainer chose Queue the export; question 3: 3 of 3 chose With the billing launch"));
  assert.ok(said(html, "p-wco-count").includes("Inside the mandate each question it voted on is a convention; api's council may decide those"));
  assert.ok(said(html, "p-wco-request").includes("The request 3 questions, 1 block, 1 detail"));
});

test("a question no member is asked about is named with why, and it is why the whole set is a person's", async () => {
  const html = await COUNCIL_SET_DRAW["council-set-words.operator"]();
  assert.ok(said(html, "p-wco-votes").includes("Question 3, Name: no member was asked. It has no named choices, so the whole set is yours."));
  assert.ok(said(html, "p-wco-count").includes("On the floor question 3: it has no named choices"));
  assert.ok(said(html, "p-wco-request").includes("Question 3, Name not classed: it has no named choices"));
  const [reads] = [String(councilWhy(SET_WORDS_ONE().record, { now: COUNCIL_NOW }))];
  assert.equal(reads, "api's council may not decide it: question 3: it has no named choices");
});

test("anyone else reads a set's votes by their keys and its questions by their place: no name, no label, no reason; an agent reads the outcome alone", async () => {
  for (const got of [SET_SPLIT(), SET_WORDS_ONE(), SET_SETTLED()]) {
    const viewer = text(await drawCouncil({ councils: [got], role: "viewer" }));
    for (const word of ["At the limit", "Per API key", "Refuse and say when", "Billing meters per key", "export limit"]) assert.ok(!viewer.includes(word), word);
    const agent = text(await drawCouncil({ councils: [got], role: "agent" }));
    for (const word of ["per-key", "queue", "launch", "Question 1"]) assert.ok(!agent.includes(word), word);
    assert.ok(!/"(?:questions|votes|choices)":\[/.test(JSON.stringify(agentCouncil(got.record))), "an agent's copy counts the questions and holds none");
  }
  assert.ok(said(await COUNCIL_SET_DRAW["council-set.viewer"](), "p-wco-votes").includes("Question 1 Question 2 Question 3 risk claude-opus-5-5 per-key refuse launch"));
});

test("what the council said stands beside each question as words, picks nothing and changes no suggestion; a set a member flagged shows none of it", async () => {
  const html = await COUNCIL_SET_DRAW["task-set-council.operator"]();
  const ask = said(html, "p-wt-ask");
  for (const words of ["The council 3 of 3 chose Per API key", "The council 2 of 3 chose Refuse and say when; the maintainer chose Queue the export", "The council 3 of 3 chose With the billing launch"]) assert.ok(ask.includes(words), words);
  // Nothing is suggested for the third question: the council's three votes leave its choice open and count for no answer.
  assert.ok(ask.includes("Start Yours to decide") && ask.includes("0 of 3 answered"));
  assert.ok(!/value="launch"[^>]* checked/.test(html), "a council's vote is not picked for a person");
  assert.ok(said(await COUNCIL_SET_DRAW["task-set-council-words.operator"](), "p-wt-ask").includes("The council no vote: it has no named choices"));
  const viewer = text(await COUNCIL_SET_DRAW["task-set-council.viewer"]());
  for (const word of ["The council 3 of 3", "per-key", "Per API key"]) assert.ok(!viewer.includes(word), word);
  const flagged = setRecord({ flagged: true });
  assert.ok(flagged.outcomes.includes("flagged"));
  assert.deepEqual([councilBeside(flagged), councilBeside({ ...SET_SPLIT().record, state: "voting" }), councilBeside(null)], [null, null, null]);
});

test("each sentence about a set names a question by its place and its choices by their labels where the reader may have them", () => {
  const { record, text: words } = SET_WOULD();
  const labelOf = labelsOf(words);
  const why = (r, over = {}) => text(councilWhy(r, { labelOf, now: COUNCIL_NOW, ...over }));
  assert.equal(why(record), "api's council is in shadow: it would choose 1: Per API key; 2: Refuse and say when; 3: With the billing launch, 3 of 3 on each, and leaves the choice to you");
  assert.equal(why(record, { choices: false }), "api's council is in shadow, and leaves the choice to you");
  assert.equal(why(SET_SPLIT().record), "api's council split: question 2: 2 of 3 chose Refuse and say when; the maintainer chose Queue the export");
  assert.equal(why(setRecord({ picks: AGREE, sure: (member, i) => (member === 1 && i === 2 ? "unsure" : "sure") })), "api's council was not sure: question 3: 3 of 3 chose With the billing launch, the maintainer unsure");
  assert.equal(why(setRecord({ picks: AGREE, classed: (i) => (i === 0 ? PRODUCT : CONVENTION) })), "it is outside the council's mandate: question 1: a product decision; api's council may not decide those");
  assert.equal(text(councilAdvice(record, labelOf)).trim(), "1: Per API key; 2: Refuse and say when; 3: With the billing launch, 3 of 3 on each");
  assert.equal(councilKindOf(record), "convention");
  assert.equal(councilKindOf(setRecord({ picks: AGREE, classed: (i) => (i === 0 ? PRODUCT : CONVENTION) })), null, "a set of two kinds is like no earlier request");
  assert.match(sayNoText({ now: COUNCIL_NOW, data: { snapshot: { triggers: { triggers: [{ type: "comment", forge: "github" }] } } } }, SET_SETTLED().record, { state: "works" }), /with the comment phrase and \/decline\./);
});

test("a person's answer to a set is one row of the shadow record: which question they answered otherwise, in the labels of an operator's page", async () => {
  const one = answeredSet(SET_WOULD(), ["per-key", "queue", "launch"]);
  assert.deepEqual([setAnswerText(one.record), setAnswerText(answeredSet(SET_WOULD(), ["per-key", "refuse", "launch"]).record), setAnswerText(answeredSet(SET_WOULD(), [null, null, null], { agreed: false }).record), setAnswerText(answeredSet(SET_WOULD(), ["per-key", null, null], { asks: true, agreed: null }).record)],
    ["answered otherwise on question 2", "answered every question as it would have", "answered in their own words", "asked pi something back first"]);
  assert.ok(said(await COUNCIL_SET_DRAW["council-set-missed.operator"](), "p-wco-count").includes("A person answered otherwise on question 2"));
  const got = await countCouncilRecord({ records: [one.record], unreadable: 0, decisions: [], held: null, now: COUNCIL_NOW, council: { setup: one.record.setup, mandate: one.record.mandate }, readText: async () => one.text });
  assert.deepEqual([got.tally.would, got.tally.agreed, got.tally.misses[0]?.would, got.tally.misses[0]?.chose], [1, 0, "1: Per API key; 2: Refuse and say when; 3: With the billing launch", "1: Per API key; 2: Queue the export; 3: With the billing launch"]);
  assert.equal(COUNCIL_SET.length, 3);
});
