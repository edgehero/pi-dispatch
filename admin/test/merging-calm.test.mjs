import assert from "node:assert/strict";
import { test } from "node:test";
import { CLASSED, drawAutomation } from "./helpers/automation-page-goldens.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { classNames, FLOOR_SHORT, mergingDid, mergingFloor, mergingMay, mergingReviewer, mergingStates, mergingStop, MERGING_PAGE_WORDS } from "../src/console/panels/merging-calm.mjs";
import { MERGE_FLOOR_LINES } from "../src/merge-gate-view.mjs";

// Issue #1710: an automation's Merging (the WorkMergingCalm card): a line a class with its newest ten decisions as marks, and what it chose beside what a person did.

const words = (markup) => cardText(String(markup ?? "")).replace(/\s+/g, " ").trim();
const panel = (page, id) => /^[^]*?(?=<\/section>)/.exec(page.slice(page.indexOf(`<section id="${id}" data-panel>`)))[0];
const GRANT = { mode: "shadow", modes: { low: "merge", normal: "shadow" }, from: ["label"], paths: ["docs/**", "src/**"], maxFiles: 10, maxLines: 300, review: { flow: "review", maxCostUsd: "0.30" }, classes: { low: ["docs/**"], person: ["src/auth/**"] } };
const bar = (marks) => ({ compared: marks.length, same: marks.filter(Boolean).length, marks, met: marks.length === 10 && marks.filter(Boolean).length >= 9, wrong: [], counted: [] });
const view = ({ role = "operator", readOnly = false, grant = GRANT, low = bar([]), normal = bar([]), record = { before: false, classes: { low, normal } }, forge = "github", ...data } = {}) => ({
  page: "trigger-merging", role, readOnly, now: 0, query: { index: 1 },
  data: { triggerGets: { pageDigest: "a".repeat(64) }, triggerDetail: { trigger: { index: 1, type: "label", forge, runKind: forge, mergeGrant: grant } }, snapshot: { doctor: { hosts: [] } }, mergeRecord: record, mergeFloor: [], mergeGateStop: { row: null }, ...data },
});

test("a class is called by the places it is about, the rest by what no class took, and a long one is counted", () => {
  assert.deepEqual(classNames(GRANT), { low: "docs", normal: "the rest of src", person: "auth" });
  assert.deepEqual(classNames({ paths: ["src/billing/**", "**/*.md"] }), { low: null, normal: "billing", person: null });
  assert.equal(classNames({ paths: ["**/*.md"] }).normal, "every .md", "a glob that names no place is said as it is");
  assert.equal(classNames({ paths: ["docs/**"], classes: { low: ["docs/**"] } }).normal, "everything else");
  assert.equal(classNames({ paths: ["a/**", "b/**", "c/**", "d/**", "e/**"] }).normal, "a, b, c and 2 more");
});

test("a class's line has its newest ten, the oldest first and what is to come last, and says what opens it", () => {
  const kinds = (markup) => [...String(markup).matchAll(/class="mrd-(ok|no|to)"/g)].map((m) => m[1]).join(" ");
  // The record gives the newest first; the line reads as time does.
  const nine = String(mergingMay(view({ grant: { ...GRANT, modes: undefined, classes: undefined }, normal: bar([true, false, true, true, true, true, true, true, true]) })));
  assert.equal(kinds(nine), "ok ok ok ok ok ok ok no ok to");
  assert.match(words(nine), /In shadow: you merge 8 of the last 9\. 1 more decision opens it/);
  const said = (marks) => words(mergingMay(view({ grant: { ...GRANT, modes: undefined, classes: undefined }, normal: bar(marks) })));
  assert.match(said([]), /none compared yet: 10 open it/);
  assert.match(said([false, false, true]), /1 of the last 3\. It takes 9 of 10/, "two that did not agree are not made good by the next seven");
  assert.match(said(Array(10).fill(true)), /10 of the last 10 as you chose/);
  // Marks a record of an earlier console does not have are not made up.
  assert.equal(kinds(mergingMay(view({ grant: { ...GRANT, modes: undefined, classes: undefined }, normal: { ...bar([true, true]), marks: undefined } }))), Array(8).fill("to").join(" "));
});

test("Turn shadow off is open at the bar alone, Back to shadow where a class merges, and neither to who may not press", () => {
  const at = (over) => String(mergingMay(view(over)));
  const met = bar(Array(10).fill(true));
  const under = at({ low: met, normal: bar([true]) });
  assert.match(under, /data-action="merge-grant-shadow"[^]*?name="class" value="low"/);
  assert.match(under, /<button[^>]*disabled[^>]*>Turn shadow off</);
  assert.doesNotMatch(under, /data-action="merge-grant-on"/);
  assert.match(at({ low: met, normal: met }), /data-action="merge-grant-on"[^]*?name="class" value="normal"/);
  for (const over of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.doesNotMatch(at({ ...over, low: met, normal: met }), /data-action|Turn shadow off|Change classes/, JSON.stringify(over));
  // On a forge where merging is not measured no class is offered it, and a record not read opens none.
  assert.doesNotMatch(at({ forge: "azure", low: met, normal: met }), /merge-grant-on/);
  const unread = at({ record: { unread: true } });
  assert.match(words(unread), /pi merges it, if its record allows it its record is not known now/);
  assert.doesNotMatch(unread, /merge-grant-on|class="mrd"/);
  // A viewer reads the same lines, as a person's.
  assert.match(words(at({ role: "viewer", low: met })), /as a person chose .* In shadow: a person merges .* Always a person's/);
});

test("what it chose: a merge nobody read back yet and a pull request still open have a clock, never a tick, and what it left is counted", () => {
  const d = (over) => ({ v: 1, runId: "gh-1", at: 0, digest: "d", mode: "shadow", outcome: "would-merge", pullRequest: 5, facts: { files: { class: "normal" } }, ...over });
  const counts = { wouldMerge: 2, merged: 1, left: 1, waiting: 0, agreed: 1, disagreed: 0 };
  const lines = (decisions, over = {}) => String(mergingDid(view({ mergeGateJournal: { decisions, counts }, ...over })));
  const page = lines([d({}), d({ runId: "gh-2", pullRequest: 6, agreement: { person: "merged" } }), d({ runId: "gh-3", pullRequest: 7, outcome: "merged" }), d({ runId: "gh-4", pullRequest: 8, outcome: "left", reason: "floor" })]);
  const top = page.slice(0, page.indexOf("<details"));
  assert.match(words(top), /Would merge #5 the rest of src, in shadow still open .*Would merge #6 the rest of src, in shadow you did too .*Merged #7 the rest of src read back in a week/);
  assert.equal((top.match(/gl-m--reached/g) ?? []).length, 1, "the one a person merged too");
  assert.doesNotMatch(top, /#8/);
  assert.match(page, /<summary class="cl-more">1 it left to you</);
  const kept = { before: false, classes: { low: bar([]), normal: { ...bar([true]), counted: ["gh-3"] } } };
  assert.match(words(lines([d({ runId: "gh-3", pullRequest: 7, outcome: "merged" })], { record: kept })), /Merged #7 the rest of src it stands/);
  assert.match(words(lines([d({ agreement: { person: "closed" } })], { role: "viewer" })), /Did it choose as a person did\? .*a person closed it/);
  assert.match(words(mergingDid(view({ mergeGateJournal: { unread: true } }))), /could not be read/);
});

test("Stop all merging stands in the page's head, and the page is told of it by nobody who may not press it", () => {
  assert.match(String(mergingStop(view())), /data-action="merge-gate-stop"/);
  for (const over of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }, { mergeGateStop: { row: { by: "ops", at: 0 } } }, { mergeGateStop: { unreadable: true } }]) assert.equal(mergingStop(view(over)), null, JSON.stringify(over));
  assert.match(words(mergingStates(view({ mergeGateStop: { unreadable: true } }))), /Not known whether it is stopped/);
  assert.equal(mergingStates(view()), null, "nothing to say is no panel");
  assert.match(words(mergingStates(view({ record: { unread: true } }))), /Its record is not known/);
});

test("the floor's chips are every line of the gate's floor, and the reviewer's three lines lead to its settings", async () => {
  assert.equal(FLOOR_SHORT.length, MERGE_FLOOR_LINES.length, "a line the gate adds has a chip");
  const own = ["infra/**", "a/**", "b/**", "c/**", "d/**", "e/**"];
  assert.match(words(mergingFloor(view({ mergeFloor: own }))), /manifests and lockfiles infra\/\*\* a\/\*\* b\/\*\* c\/\*\* 2 more/);
  assert.match(words(mergingFloor(view({ mergeFloor: null }))), /This deployment's own part is not known now/);
  const page = await drawAutomation({ page: "trigger-merging", file: { grant: CLASSED }, merging: { classed: true } });
  assert.equal((panel(page, "p-wmgc-rev").match(/href="\/automation\/triggers\/2\/edit#wae-merging"/g) ?? []).length, 3);
  assert.match(words(mergingReviewer(view({ grant: { ...GRANT, review: undefined } }))), /None: the checks and the paths decide alone/);
  assert.ok(page.includes(MERGING_PAGE_WORDS.foot));
});
