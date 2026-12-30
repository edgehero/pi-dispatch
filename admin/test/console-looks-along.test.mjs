/**
 * What someone who looks along sees (issue #1734, the WorkViewerCalm card, `REQ-CONSOLE-SECURITY` (l)): the same numbers in the same places, who
 * can answer by name, and no control, no way to a page that is not theirs, and nothing that says it needs them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LOOK_WORDS, allAnswerers, answerersOf, anyAnswerer, homeLooks } from "../src/console/panels/looks-along.mjs";
import { PAGES, loadPageData, renderPage } from "../src/console/pages.mjs";
import { errorPage } from "../src/console/error-pages.mjs";
import { ANSWERERS, drawPanelState } from "./helpers/panel-goldens.mjs";
import { TASK_DRAW } from "./helpers/task-page-goldens.mjs";

const GOLDENS = new URL("fixtures/console/", import.meta.url);
const viewers = readdirSync(GOLDENS, { recursive: true }).filter((f) => f.endsWith(".viewer.html"));
const words = (html) => String(html).replace(/<(script|style|head)\b[^]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const panel = (html, id) => new RegExp(`<section id="${id}" data-panel>([^]*?)(?=<section id="p-|</main>)`).exec(String(html))?.[1] ?? null;
const view = (answer, by = {}, over = {}) => ({ role: "viewer", name: "lee", now: Date.parse("2026-10-08T15:39:00Z"), data: { answerers: { answer, by } }, ...over });

test("over every page drawn for a viewer: no control that changes something, and no way to a page that is an operator's", () => {
  const closed = Object.values(PAGES).filter((p) => p.auth === "operator").map((p) => p.path);
  assert.ok(viewers.length > 600 && closed.length > 0, `${viewers.length} pages, ${closed.length} closed ones`);
  const bad = [];
  for (const file of viewers) {
    const page = readFileSync(new URL(file, GOLDENS), "utf8");
    for (const [, name] of page.matchAll(/data-action="([^"]+)"/g)) bad.push(`${file}: the action ${name}`);
    for (const [form] of page.matchAll(/<form\b[^>]*method="post"[^>]*>/gi)) bad.push(`${file}: ${form}`);
    for (const [, path] of page.matchAll(/href="([^"#?]+)/g)) if (closed.includes(path)) bad.push(`${file}: a way to ${path}`);
  }
  assert.deepEqual(bad, []);
});

test("over every page drawn for a viewer: no title of any work, no question and no goal's name", () => {
  const helpers = new URL("helpers/", import.meta.url), said = new Set(["Customers can pay by invoice", "Refunds are right"]);
  for (const file of readdirSync(helpers).filter((f) => f.endsWith(".mjs"))) for (const [, words] of readFileSync(new URL(file, helpers), "utf8").matchAll(/\b(?:title|question): "([A-Z][^"]{8,})"/g)) said.add(words);
  const pages = (some) => some.map((file) => [file, words(readFileSync(new URL(file, GOLDENS), "utf8")).replace(/&amp;/g, "&").replace(/&quot;/g, '"')]);
  const operators = pages(readdirSync(GOLDENS, { recursive: true }).filter((f) => f.endsWith(".operator.html")));
  const drawn = [...said].filter((one) => operators.some(([, page]) => page.includes(one)));
  assert.ok(drawn.length > 50, `${drawn.length} of them stand on an operator's page`);
  // A page drawn for an agent's token is stored among the viewers' by its name.
  const bad = pages(viewers.filter((f) => !f.endsWith("-agent.viewer.html"))).flatMap(([file, page]) => drawn.filter((one) => page.includes(one)).map((one) => `${file}: ${one}`));
  assert.deepEqual(bad, []);
});

test("every page's frame takes the purple away from a viewer, and from nobody else", () => {
  const bare = [], more = [];
  for (const file of readdirSync(GOLDENS, { recursive: true }).filter((f) => f.endsWith(".html"))) {
    const page = readFileSync(new URL(file, GOLDENS), "utf8");
    if (!/<div class="wf[ "]/.test(page)) continue;
    const looks = /<div class="wf wf--looks/.test(page);
    // A page drawn for an agent's token is stored among the viewers' by its name; its reader is no person.
    if (file.endsWith(".viewer.html") && !file.endsWith("-agent.viewer.html") && !looks) bare.push(file);
    if (file.endsWith(".operator.html") && looks) more.push(file);
  }
  assert.deepEqual([bare, more], [[], []]);
});

test("the people who can answer are named, a few of them, and are a person where nobody can be", () => {
  assert.deepEqual([anyAnswerer(view(["ops"])), allAnswerers(view(["ops"]))], ["ops", "ops"]);
  assert.deepEqual([anyAnswerer(view(["ops", "sam"])), allAnswerers(view(["ops", "sam"]))], ["ops or sam", "ops and sam"]);
  assert.equal(anyAnswerer(view(["ann", "bo", "cy"])), "ann, bo or cy");
  assert.equal(allAnswerers(view(["ann", "bo", "cy", "di", "ed"])), "ann, bo and 3 others");
  for (const data of [{}, { answerers: null }, { answerers: { answer: [] } }, { answerers: { answer: "ops" } }]) {
    assert.deepEqual([anyAnswerer(view([], {}, { data })), allAnswerers(view([], {}, { data }))], ["a person", null]);
    assert.match(words(homeLooks(view([], {}, { data }))), /To do more, ask whoever runs this console/);
  }
  // An operator's page and an agent's draw no name, also where the data were there.
  for (const role of ["operator", "agent"]) {
    assert.deepEqual(answerersOf(view(["ops", "sam"], {}, { role })), []);
    assert.equal(String(homeLooks(view(["ops"], {}, { role }))), "");
  }
});

test("who invited them is said to that viewer alone, and a name with markup is text", () => {
  const by = { lee: { by: "ops", at: Date.parse("2026-10-08T09:00:00Z") }, watcher: { by: "sam", at: 0 } };
  const own = words(homeLooks(view(["ops", "sam"], by)));
  assert.match(own, /To do more, ask ops or sam ops invited you on /);
  assert.ok(!own.includes("watcher"), own);
  assert.doesNotMatch(words(homeLooks(view(["ops"], by, { name: "kim" }))), /invited you/);
  assert.doesNotMatch(words(homeLooks(view(["ops"], by, { name: "constructor" }))), /invited you/);
  const hostile = String(homeLooks(view(["<img src=x>"], { lee: { by: "<b>x", at: 1 } })));
  assert.ok(!hostile.includes("<img") && !hostile.includes("<b>x"), hostile);
});

test("the names are read for a viewer's page and for a shared live load, never for an agent, an operator or the chat, and a failed read draws the page", async () => {
  let reads = 0;
  const deps = { now: () => 0, env: {}, answerers: () => { reads += 1; return ANSWERERS(); } };
  const read = async (who) => { reads = 0; const data = await loadPageData("overview", {}, deps, who); return [reads, data.answerers]; };
  assert.deepEqual(await read({ role: "viewer", readOnly: false }), [1, ANSWERERS()]);
  assert.deepEqual(await read({ live: true }), [1, ANSWERERS()]);
  for (const who of [{ role: "operator" }, { role: "agent" }, { role: "agent", live: true }, { role: "viewer", chat: true }, { role: "operator", chat: true }, undefined]) assert.deepEqual(await read(who), [0, undefined], JSON.stringify(who));
  const broken = await loadPageData("overview", {}, { ...deps, answerers: () => { throw new Error("EACCES"); } }, { role: "viewer" });
  assert.equal(broken.answerers, null);
  // An operator's tab on the same shared load draws none of them.
  const data = await loadPageData("overview", {}, deps, { live: true });
  const { html } = await renderPage("overview", { query: {}, session: { id: "s", name: "kim", role: "operator" }, data, readOnly: false, theme: null, flash: null, maxStreams: 4 });
  assert.ok(!words(html).includes("sam") && !words(html).includes(LOOK_WORDS.title));
});

test("a viewer's Home: where the work is first, the goals by their day beside what waits for whom, and no goal's name", async () => {
  const page = String(await drawPanelState("overview-looks.viewer"));
  const order = [...page.matchAll(/<section id="(p-w(?:hc|vwc)-[a-z]+)" data-panel>(?=[^\s])(?!<\/section>)/g)].map((m) => m[1]);
  assert.deepEqual(order, ["p-whc-work", "p-whc-goals", "p-whc-you", "p-whc-today", "p-whc-pins", "p-whc-week", "p-wvwc-may"]);
  assert.match(words(panel(page, "p-whc-goals")), /^Goals All A goal by 14 Nov /);
  assert.match(words(panel(page, "p-whc-you")), /^Waits for ops or sam you have nothing to do \? Question, api#131 /);
  assert.doesNotMatch(words(panel(page, "p-whc-work")), /Needs you/);
  const own = words(await drawPanelState("overview-full.operator"));
  assert.ok(own.includes("Needs you") && !own.includes(LOOK_WORDS.title));
});

test("a task that asks says whom it waits for, who can read it, and nothing of what it asks", async () => {
  const page = words(await TASK_DRAW["task-looks.viewer"]());
  assert.match(page, /Waits for ops or sam 1 /);
  assert.match(page, /What pi asks, only ops and sam can read\./);
  assert.ok(!page.includes("Needs you 1"));
  // The goals it holds up are named by their day, and never by name.
  assert.match(page, /It holds up A goal by 24 Oct /);
  for (const name of ["Exports are stable", "Billing launch"]) assert.ok(!page.includes(name), name);
});

test("a page that is not theirs says whose it is, that they are still signed in, and where they can go", () => {
  const draw = (over) => words(errorPage({ kind: "operators-only", session: { name: "lee", role: "viewer" }, page: "audit", ...over }).html);
  assert.match(draw({ answerers: { answer: ["ops", "sam"], by: {} } }), /This page is for ops and sam Audit log is theirs to read\. You were not signed out, so the rest of the console is still open to you\. Go to Home/);
  const unnamed = draw({});
  assert.ok(!unnamed.includes("ops and sam") && unnamed.includes("Go to Home"), unnamed);
});
