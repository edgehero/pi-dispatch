import assert from "node:assert/strict";
import { test } from "node:test";
import { TASKS_DRAW } from "./helpers/task-goldens.mjs";

// Issue #1723: Home names a goal that was completed and is on its way to proven, and none that is proven.

const draw = async (state) => String(await TASKS_DRAW[state]());
/** What the panel Goals says, without its marks' names. */
const goals = (page) => /<section id="p-whc-goals"[^>]*>(.*?)<\/section>/s.exec(page)[1];
const said = (html) => html.replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const headline = (page) => said(/<main.*?<\/h1>(.*?)<\/header>/s.exec(page)?.[1] ?? page.slice(page.indexOf("<h1"), page.indexOf("p-whc-goals")));

test("Home has one goal that was completed and is not proven yet: the one completed last, after those that are open", async () => {
  const text = said(goals(await draw("overview-goals-held.operator")));
  assert.match(text, /The API is safe to build on api completed, 2 of 7 days$/, "as the last line");
  assert.ok(text.indexOf("Exports are stable") < text.indexOf("The API is safe"), "an open goal comes first");
  assert.doesNotMatch(text, /Search finds it/, "the one completed before it stands on Goals");
  assert.doesNotMatch(text, /Customers can sign in/, "a proven goal has left Home");
});

test("a goal that is completed is never the one the line under the greeting speaks of, also where its day comes first", async () => {
  assert.doesNotMatch(headline(await draw("overview-goals-held.operator")), /The API is safe/);
});

test("where every goal is proven Home says so, and leads to Goals and to a new one", async () => {
  const page = goals(await draw("overview-goals-proven.operator"));
  assert.match(said(page), /Every goal is proven\./);
  assert.match(page, /href="\/goals"[^>]*>All</);
  assert.match(said(page), /New goal/);
});

test("a viewer reads both steps and the days, and no goal's name", async () => {
  const text = said(goals(await draw("overview-goals-held.viewer")));
  assert.match(text, /A goal api completed, 2 of 7 days$/);
  assert.doesNotMatch(text, /The API is safe|Exports are stable/);
});
