import { test } from "node:test";
import assert from "node:assert/strict";
import { blockedItemOf } from "../src/blocked-item.mjs";
import { needsItemsOf, needsOf, overviewHeadline } from "../src/console/panels/overview.mjs";
import { NOW, snapshot, viewOf } from "./helpers/overview-snapshot.mjs";

// Issue #1645: what the first request says it holds up, named as pi-dispatch names an item, in the headline.

const API = (n) => `github:acme/api#${n}`;
const textOf = (html) => String(html).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,:])/g, "$1").trim();

test("an item a request says it blocks is read as pi-dispatch names it, beside the item the request is on", () => {
  for (const [ref, on, item] of [
    ["#140", API(131), API(140)], ["acme/billing#270", API(131), "github:acme/billing#270"], ["https://github.com/acme/api/issues/140", API(131), API(140)],
    ["https://github.com/acme/api/pull/9", API(131), API(9)], ["https://github.com/acme/api/pull/9/files", API(131), API(9)], ["https://git.test/base/acme/api/pulls/9", "forgejo:acme/api#1", "forgejo:acme/api#9"],
    ["https://github.com/acme/api/actions/runs/9", API(131), null], ["https://gitlab.test/acme/sub/web/-/merge_requests/4/diffs", "gitlab:acme/sub/web#3", "gitlab:acme/sub/web!4"], ["https://gitlab.test/acme/sub/web/-/pipelines/4", "gitlab:acme/sub/web#3", null],
    ["https://dev.azure.com/org/Shop/_workitems/edit/12", "azure:Shop/web!5", "azure:Shop#12"], ["https://dev.azure.com/org/Shop%20A/_git/web/pullrequest/6", "azure:Shop/web!5", "azure:Shop A/web!6"], ["!7", "gitlab:acme/sub/web#3", "gitlab:acme/sub/web!7"], ["https://gitlab.test/acme/sub/web/-/issues/4", "gitlab:acme/sub/web#3", "gitlab:acme/sub/web#4"],
    ["https://gitlab.test/acme/sub/web/-/merge_requests/4", "gitlab:acme/sub/web#3", "gitlab:acme/sub/web!4"], ["#12", "azure:Shop/web!5", "azure:Shop#12"], ["!6", "azure:Shop/web!5", "azure:Shop/web!6"],
    ["#140", null, null], ["the export", API(131), null], [null, API(131), null], ["https://example.test/x", API(131), null], ["https://%", API(131), null],
  ]) assert.equal(blockedItemOf(ref, on), item, `${ref} beside ${on}`);
});

test("the greeting says what the first request blocks, to an operator alone", () => {
  const ask = { target: "acme/api#131", kind: "github", jobId: "gh-2f6a", project: "api", parkedAt: NOW - 60_000, ageMs: 60_000, answered: false, chainCount: null, answering: false, question: { id: "q1", cue: "input" } };
  const said = (blocks, { role = "operator", parked = [ask] } = {}) => {
    const view = viewOf(snapshot({ parked }), { role });
    return textOf(overviewHeadline({ ...view, data: { ...view.data, requestTexts: { texts: { q1: { text: "Which one?", request: { blocks: blocks.map((ref) => ({ ref, why: "x" })) } } } } } }));
  };
  assert.match(said(["#176"]), /The first request blocks api#176\. /);
  assert.match(said(["acme/billing#270"]), /The first request blocks billing#270\. /);
  assert.match(said(["#176", "acme/billing#270"]), /The first request blocks api#176 and billing#270\. /);
  assert.match(said(["#1", "#2", "#3", "#4", "#5"]), /blocks api#1, api#2, api#3 and 2 more\. /);
  assert.doesNotMatch(said([]), /blocks/);
  assert.doesNotMatch(said(["#176"], { role: "viewer" }), /blocks/);
  assert.doesNotMatch(said(["#176"], { parked: [] }), /blocks/);
});

test("what an always-on automation's question holds up is read beside the task its question is on", () => {
  const id = "a".repeat(64);
  const row = { resident: "triage", jobId: null, project: "api", parkedAt: NOW - 60_000, ageMs: 60_000, answered: false, question: { id, cue: "input", state: "open" } };
  const work = { read: "whole", byItem: {}, cards: { you: [{ item: API(131), project: "api", questions: [id] }] } };
  const view = viewOf(snapshot({ parked: [row], work }));
  const item = needsItemsOf(needsOf(view.data.snapshot, { now: NOW }), { ...view, data: { ...view.data, questionChoices: { words: { [id]: { text: "Which one?", request: { blocks: [{ ref: "#176", why: "x" }] } } } } } }, new Map()).find((it) => it.kind === "resident-question");
  assert.deepEqual([item.blocked, item.blockedOn], [["#176"], API(131)]);
});
