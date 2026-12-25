/** What a run was told of its project and what it proposed for it, on an ended run's page (issues #1317, #1328). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { KNOWLEDGE_SKIPPED, NOTES_WHY, recordedKnowledge, recordedNotes } from "@edgehero/pi-dispatch/knowledge-record";
import { knowledgeRows, NOT_KEPT_WORDS, notesText, proposedLinks, TOLD_NOTHING_WORDS, toldText } from "../src/console/panels/run-knowledge.mjs";
import { drawEnded, endedRecord, KNOWLEDGE_FACTS } from "./helpers/run-ended-goldens.mjs";

const told = (knowledge, over = {}) => toldText(endedRecord({ knowledge, ...over })).filter(Boolean).join("; ");

test("every word a record may hold for why has a sentence, and no sentence is for a word there is none of", () => {
  assert.deepEqual(Object.keys(TOLD_NOTHING_WORDS).sort(), [...KNOWLEDGE_SKIPPED].sort());
  assert.deepEqual(Object.keys(NOT_KEPT_WORDS).sort(), [...NOTES_WHY].sort());
});

test("Knowledge says what was given, held back and did not fit, or why none", () => {
  assert.equal(told(recordedKnowledge({ given: 4, stale: 1, left: 1 })), "4 standing answers given; 1 left out until a person agrees to it again, 1 did not fit");
  assert.equal(told({ given: 1, stale: 0, left: 0 }), "1 standing answer given");
  assert.equal(told({ given: 0, stale: 0, left: 0 }), "none given; the project has no answer about this repository or folder");
  assert.equal(told({ given: 0, stale: 3, left: 0 }), "none given; 3 left out until a person agrees to them again");
  for (const skipped of KNOWLEDGE_SKIPPED) assert.equal(told(recordedKnowledge({ skipped })), `none; ${TOLD_NOTHING_WORDS[skipped]}`);
  assert.match(told(undefined), /^none; its automation does not ask for it/);
  assert.match(told(undefined, { project: null }), /^none; it runs for no project/);
  assert.match(told(undefined, { outcome: "policy", reason: "over-budget", exitCode: null, loaded: null }), /^none; it ended before anything was handed to it/);
  // A shape a later release writes is not read as none.
  assert.match(told({ given: 2 }), /^not known/);
});

test("Proposed notes says how many were kept and why the first other one was not; nothing for a run that could propose none", () => {
  const say = (facts) => notesText(recordedNotes(facts))?.filter(Boolean).join("; ") ?? null;
  assert.equal(say({ proposed: 2, kept: 1, why: "known" }), "2 proposed, 1 kept for a person; not kept: the project had the same one already, or a person had dismissed it");
  assert.equal(say({ proposed: 3, kept: 0, why: "full" }), "3 proposed, none kept for a person; the first not kept: the project held as many notes as it can");
  assert.equal(say({ proposed: 1, kept: 1 }), "1 proposed, 1 kept for a person");
  assert.equal(say({ proposed: 0, kept: 0 }), "none");
  assert.equal(say({ proposed: 0, kept: 0, why: "too-large" }), "none; the file it left was too large");
  assert.equal(notesText(undefined), null);
  assert.deepEqual(knowledgeRows(endedRecord()).map((r) => r.label), ["Knowledge"]);
  assert.deepEqual(knowledgeRows(endedRecord(KNOWLEDGE_FACTS)).map((r) => r.label), ["Knowledge", "Proposed notes", "Proposed view"]);
});

test("the ended run's page draws them for an operator with the way to what waits, and for a viewer without it", async () => {
  const [operator, viewer] = [await drawEnded({ record: endedRecord(KNOWLEDGE_FACTS) }), await drawEnded({ role: "viewer", record: endedRecord(KNOWLEDGE_FACTS) })];
  for (const page of [operator, viewer]) {
    assert.match(page, /4 standing answers given/);
    assert.match(page, /2 proposed, 1 kept for a person/);
    assert.match(page, /lag, project web: proposed for a person to adopt/);
    // The record is of the run's end: a person may have settled any of it since, so nothing here says what waits now.
    assert.ok(!/waits for a person to adopt|Notes that wait/.test(page));
  }
  assert.match(operator, /href="\/projects\/web\/knowledge#p-wk-proposed"/);
  assert.match(operator, /href="\/projects\/web\/views"/);
  assert.ok(!/#p-wk-proposed|\/projects\/web\/views/.test(viewer));
  assert.equal(operator.split("Proposed view").length - 1, 1, "once, not also under the hood");
  // Nothing of it waits: no link to an empty list.
  assert.equal(proposedLinks(endedRecord({ notes: { proposed: 1, kept: 0, why: "full" }, viewProposal: { project: "web", outcome: "unchanged", reason: null, view: "lag" } }), true), null);
});
