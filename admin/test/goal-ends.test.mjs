import assert from "node:assert/strict";
import { test } from "node:test";
import { PROVEN_DAYS } from "@edgehero/pi-dispatch/goal-steps";
import { GOALS_CSS, HOVER_GOALS, ROADMAP_CSS } from "../src/console/goals-css.mjs";
import { parsePageQuery } from "../src/console/pages.mjs";
import { drawGoals, ENDS, EVENTS, GOALS, ID, SAMPLE, TITLES, gh } from "./helpers/goals-goldens.mjs";

const PAGES_NOW = SAMPLE.now;
const sam = { by: "sam", role: "person", at: PAGES_NOW - 5 * 86_400_000 };

// Issue #1723 (REQ-GOALS): what a goal's page says once its work is done, and who may answer there. Whether a goal is completed or proven is the worker's to say (`goal-steps.test.mjs`).

const panel = (html, id) => { const from = html.indexOf(`<section id="${id}"`); return from < 0 ? "" : html.slice(from, html.indexOf("</section>", from)); };
const said = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").trim();
const end = async (name, more = {}) => { const [id, sample, told] = ENDS[name]; return (await drawGoals("goal", { query: `id=${id}`, sample, told, ...more })).html; };

test("no reader but an operator gets a name, a title or who said it, on any way a goal can end", async () => {
  const words = [...GOALS.flatMap((g) => [g.name, g.why]), ...Object.values(TITLES), ...EVENTS.map((e) => e.line), "sam", "alice", "Which card?"].filter((w) => typeof w === "string");
  for (const role of ["viewer", "agent"]) for (const name of Object.keys(ENDS)) {
    const html = await end(name, { role });
    const text = said(html.slice(html.indexOf("<main")));
    for (const word of words) assert.ok(!new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text), `${role}, ${name}: "${word}"`);
    assert.doesNotMatch(html, /data-action="(?:goal-|main-)|[?&]form=/, `${role}, ${name}: nothing to press`);
  }
  assert.match(said(panel(await end("said", { role: "viewer" }), "p-wgd-said")), /Completed, a person said so/);
});

test("the question whether a goal is completed is put once, to who may answer it", async () => {
  const asked = panel(await end("asks"), "p-wgd-asks");
  assert.match(said(asked), /All 3 tasks are done\. Is this goal completed\?/);
  assert.equal([...asked.matchAll(/data-action="goal-reached"/g)].length, 2, "Completed and Not yet");
  for (const more of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.equal(said(panel(await end("asks", more), "p-wgd-asks")), "", JSON.stringify(more));
  for (const name of Object.keys(ENDS).filter((n) => n !== "asks")) assert.equal(said(panel(await end(name), "p-wgd-asks")), "", name);
});

test("the days of the proof are the days a part needs, and only a passed test ends them", async () => {
  const boxes = (html) => [...panel(html, "p-wgd-held").matchAll(/<li class="d7-(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(boxes(await end("over")), ["ok", "now", "to", "to", "to", "to", "end"]);
  const waits = await end("untested");
  assert.equal(boxes(waits).length, PROVEN_DAYS);
  assert.match(said(panel(waits, "p-wgd-held")), /it waits for a test of main\. Only a passed test makes it proven\. Nothing tests main of web/);
  assert.match(panel(waits, "p-wgd-held"), /href="[^"]*starts=merge[^"]*"[^>]*>Set up a test</);
  assert.doesNotMatch(panel(await end("untested", { role: "viewer" }), "p-wgd-held"), /Set up a test/);
  assert.match(said(panel(waits, "p-goal-track")), /Proven from 6 Oct waits for a test/, "never the word proven alone");
});

test("a person's word beside a part: nothing says that it is untested, and no button gives it the part it has", async () => {
  const [id, sample, told] = ENDS.said;
  const word = { at: PAGES_NOW - 2 * 86_400_000, by: "sam", role: "person" };
  const withPart = (state, steps) => drawGoals("goal", { query: `id=${id}`, told, sample: { ...sample, goals: sample.goals.map((g) => (g.id === id ? { ...g, parts: [{ project: "web", part: "checkout" }] } : g)), parts: { ...SAMPLE.parts, "web/checkout": state }, kept: { ...sample.kept, [id]: { ...sample.kept[id], steps } } } });
  const building = (await withPart({ state: "building", since: word.at, works: null, passed: null }, { completed: word, from: null, tested: null, proven: null })).html;
  assert.match(said(panel(building, "p-wgd-said")), /Its 7 days start once all of its parts work\. Take it back$/);
  assert.doesNotMatch(building, /Nothing tests it|nothing tests it|Give it a part/);
  const runs = (await withPart({ state: "works", since: word.at, works: word.at, passed: null }, { completed: word, from: word.at, tested: null, proven: null })).html;
  assert.equal(said(panel(runs, "p-wgd-said")), "", "its days say more");
  assert.match(said(panel(runs, "p-wgd-held")), /2 of 7 days/);
  assert.match(panel(await end("said"), "p-wgd-said"), /form=part[^"]*"[^>]*>.*Give it a part/);
  assert.match(panel((await drawGoals("goal", { query: `id=${id}&form=part`, sample, told })).html, "p-wgp-form"), /<details class="wf-fold" open>/, "where a part is given");
  const [saidId, saidSample, saidTold] = ENDS.said;
  assert.match(panel((await drawGoals("goal", { query: `id=${saidId}&form=part`, sample: saidSample, told: saidTold })).html, "p-wgp-form"), /href="[^"]*#p-wgd-said"[^>]*>Close/, "and Close goes back beside who said it");
});

test("a new subgoal that was never completed is no fault, and a task in Later is counted once", async () => {
  const [id, sample, told] = ENDS.over;
  const fresh = { v: 1, id: "g0000000000ff", name: "One more", helps: [id], projects: [], parts: [], made: { at: PAGES_NOW - 1000, by: "sam", role: "person" } };
  const { html } = await drawGoals("goal", { query: `id=${id}`, sample: { ...sample, goals: [...sample.goals, fresh], kept: { ...sample.kept, [id]: { ...sample.kept[id], steps: null, state: "work" } } }, told: { ...told, events: [{ at: PAGES_NOW - 1000, goal: id, k: "back", on: fresh.id }, ...told.events] } });
  assert.equal(said(panel(html, "p-wgd-broke")), "");
  assert.doesNotMatch(html, /tone-failed[^>]*>[^<]*<[^>]*>[^<]*One more is not completed/);
  const later = await drawGoals("goal", { query: `id=${ID.answers}`, sample: { set: { ...SAMPLE.set, [gh("docs", 77)]: { goal: null, ...sam }, [gh("api", 97)]: { goal: ID.answers, ...sam } }, goals: GOALS.map((g) => (g.id === ID.answers ? { ...g, projects: [] } : g)) } });
  assert.match(said(panel(later.html, "p-goal-track")), /Completed [^.]*\b1 task to go/);
});

test("a part that broke opens the goal again, with the merge it came in with and who repairs it", async () => {
  const html = await end("broke");
  assert.match(said(panel(html, "p-wgd-broke")), /Checkout broke on 7 Oct\. The test of main fails since acme\/web#519 or #518 was merged\. pi repairs it\./);
  assert.match(said(panel(html, "p-goal-track")), /Completed again by/);
  assert.equal(panel(html, "p-wgd-held") === "" || said(panel(html, "p-wgd-held")) === "", true, "no days run");
  assert.match(said(panel(html, "p-wgp-story")), /It is not completed any more.*This goal is completed/, "the first time stays");
});

test("an address of before asks for what took its place", () => {
  for (const [query, show] of [["show=reached", "proven"], ["show=completed", "completed"], ["show=proven", "proven"]]) assert.equal(parsePageQuery("goals", new URLSearchParams(query)).query.show, show, query);
  assert.ok(parsePageQuery("goals", new URLSearchParams("news=reached")).query, "and one of What happened is not refused");
  assert.ok(parsePageQuery("goal", new URLSearchParams(`id=${ID.exports}&form=reached`)).query);
});

test("which goal a task is for is shown by the stylesheet: by the keyboard as by the mouse, for every number the page gives, and it stands in words too", async () => {
  for (let n = 0; n < HOVER_GOALS; n++) for (const how of ["hover", "focus-visible"]) assert.ok(ROADMAP_CSS.includes(`.gof:not(.rm-lanes--dragging):has(.gof-o${n}:${how}) .gof-u:not(.gof-k${n})`), `${n} ${how}`);
  // Where there is no pointer to take away, on a phone, and while a task is dragged, nothing fades.
  const pointed = [...ROADMAP_CSS.matchAll(/@media \(hover: hover\) and \(min-width: 761px\) \{[^]*?\n\}/g)].map((m) => m[0]).join("");
  const fades = (css) => css.split("opacity: .26").length - 1;
  assert.ok(fades(pointed) > HOVER_GOALS && fades(pointed) === fades(ROADMAP_CSS));
  assert.doesNotMatch(GOALS_CSS, /gof-o/, "the Roadmap's alone");
  const { html } = await drawGoals("project-roadmap", { query: "id=api" });
  const road = panel(html, "p-wrc-road");
  const [on, keep] = ["o", "k"].map((k) => new Set([...road.matchAll(new RegExp(`gof-${k}(\\d+)`, "g"))].map((m) => Number(m[1]))));
  assert.ok(on.size > 1);
  for (const n of on) assert.ok(n < HOVER_GOALS && keep.has(n), `a goal ${n} that is pointed at keeps something`);
});
