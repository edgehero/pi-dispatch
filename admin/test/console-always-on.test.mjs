/**
 * Automations > Always on and New always-on automation (issue #1792, the WorkAlwaysOnCalm and WorkAlwaysOnNewCalm cards): seven of them on three
 * machines, each in a state of its own, read by each role; what a machine keeps for them; and what the new form offers. What each state is and who
 * may read it is `console-residents.test.mjs`'s, and what the form sends `console-resident-edit.test.mjs`'s.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { builtinStarters } from "@edgehero/pi-dispatch/starter-format";
import { starterGalleryView } from "../src/starter-apply.mjs";
import { parsePageQuery } from "../src/console/pages.mjs";
import { ALWAYS_ON_NEW_WORDS, newReady } from "../src/console/panels/always-on-new.mjs";
import { residentsRoom } from "../src/console/panels/always-on.mjs";
import { STARTER_BOARDS } from "../src/console/panels/starter-words.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";
import { RESIDENTS_DRAW, draw } from "./helpers/residents-goldens.mjs";

const page = async (state) => parseDocument(String(await RESIDENTS_DRAW[state]()));
const runs = (node) => (node.nodeType === 3 ? [node.data] : node.childNodes.flatMap(runs));
const text = (el) => runs(el).join(" ").replace(/\s+/g, " ").trim();
const rows = (doc) => doc.getElementById("p-waoc-all").querySelectorAll("li[data-resident]");
const row = (doc, name) => rows(doc).find((r) => r.getAttribute("data-resident") === name);

test("Always on: what needs a person leads, and each line has its switch, how it stands, its machine and its day (#1792)", async () => {
  const doc = await page("residents-seven.operator");
  assert.deepEqual(doc.getElementById("p-waoc-look").querySelectorAll("li").map((li) => /(ops-desk stopped|lint-desk can't start|triage asks a question)/.exec(text(li))?.[1]), ["ops-desk stopped", "lint-desk can't start", "triage asks a question"]);
  assert.match(String(doc.getElementById("p-waoc-look").querySelectorAll("a").at(-1).getAttribute("href")), /residents\/triage#p-wrsc-ask$/, "Answer opens what it asks");
  assert.deepEqual(rows(doc).map((r) => r.getAttribute("data-resident")), ["ops-desk", "lint-desk", "triage", "labeler", "docs-bot", "inbox-desk", "release-desk"], "triage and labeler work together, so they stand together");
  const act = (name) => row(doc, name).querySelector("form")?.getAttribute("data-action") ?? null;
  assert.deepEqual(["triage", "labeler", "ops-desk", "release-desk", "lint-desk"].map(act), ["resident-pause", "resident-pause", "resident-resume", "resident-resume", null]);
  assert.match(text(row(doc, "release-desk")), /paused by ops at .* mini1 \$0\.12 of \$1\.00/);
  assert.match(text(row(doc, "labeler")), /build3 no model$/);
  assert.match(text(doc.getElementById("p-waoc-all")), /\$1\.79 today, of \$11\.00 All 7 Running 4 Not running 3/);
  const off = await page("residents-seven-off.operator");
  assert.deepEqual(rows(off).map((r) => r.getAttribute("data-resident")), ["ops-desk", "lint-desk", "release-desk"]);
});

test("Always on, as a viewer: no switch, no purpose, no reason and nobody's name (#1792)", async () => {
  const doc = await page("residents-seven.viewer"), main = doc.querySelector("main");
  assert.equal(main.querySelectorAll("form").filter((f) => f.hasAttribute("data-action")).length, 0);
  assert.doesNotMatch(text(main), /image-capability|by ops|changelog|New always-on automation/);
  assert.match(text(row(doc, "release-desk")), /^Off release-desk .*paused at /);
  assert.match(text(row(doc, "triage")), /works with labeler/);
});

test("What they hold: of what a machine has for jobs and these together; no share is drawn where a machine has no budget, and none is made up (#1792)", async () => {
  const doc = await page("residents-seven.operator"), room = doc.getElementById("p-waoc-room");
  assert.match(text(room), /build3 triage and labeler 1\.5 of 25\.5 GiB mini1 docs-bot and inbox-desk 2 of 18 GiB mini2 1 of them 1 GiB/);
  assert.equal(room.querySelectorAll("svg.nd-bar").length, 2);
  assert.doesNotMatch(String(await RESIDENTS_DRAW["residents-seven.operator"]()), /NaN|undefined/);
  const read = (budgetMemMiB) => String(residentsRoom({ role: "operator", now: 0, data: { snapshot: { residents: { state: "read", rows: [] }, hostBudgets: [{ name: "m", residentMemMiB: "512", residentCpuCenti: "50", residentCount: "1", budgetMemMiB }] } } }));
  assert.match(read("1536"), /width="25\.0%"/);
  for (const none of ["off", undefined, "0", "a lot"]) assert.doesNotMatch(read(none), /nd-bar/, String(none));
});

test("Always on: with none it says what one is for, once, and leads to both ways to get one (#1792)", async () => {
  const doc = await page("residents-none.operator"), all = doc.getElementById("p-waoc-all");
  assert.match(text(all), /None yet .*One runs all day beside the jobs/);
  assert.deepEqual(all.querySelectorAll("a").map((a) => a.getAttribute("href")), ["/automation/residents/new", "/automation/starters"]);
  for (const id of ["p-waoc-look", "p-waoc-room", "p-waoc-rest", "p-waoc-pair"]) assert.equal(text(doc.getElementById(id)), "", id);
});

test("the list's address takes which of them to show, and nothing else (#1792)", () => {
  for (const show of ["running", "off", "unknown"]) assert.deepEqual({ ...parsePageQuery("residents", `show=${show}`).query }, { show });
  assert.deepEqual({ ...parsePageQuery("residents", "").query }, {});
  for (const bad of ["show=all", "show=x", "name=triage"]) assert.ok(parsePageQuery("residents", bad).refusal, bad);
});

test("New always-on automation: four that are ready and not here yet, the old addresses, and no form where nothing can be changed (#1792)", async () => {
  const keep = builtinStarters().filter((s) => Object.keys(s.doc.residents ?? {}).length > 0).map((s) => s.name);
  assert.deepEqual(Object.keys(STARTER_BOARDS).sort(), keep.sort(), "a name for each starter that brings one, and for no other");
  const doc = await page("resident-new.operator");
  assert.match(text(doc.getElementById("p-waon-ready")), /A triage board .*\$0\.30 a day at most .*A docs steward .*An editor .*A desk for leads/);
  const with1 = String(newReady({ role: "operator", data: { starters: starterGalleryView({ builtins: builtinStarters(), applied: [{ name: "dev-team", state: "applied" }] }) } }));
  assert.doesNotMatch(with1, /A triage board/);
  assert.match(with1, /A support desk/, "the next one takes its place");
  assert.equal(String(newReady({ role: "operator", data: { starters: null } })), "", "starters that were not read are not said to be none");
  const fill = await page("resident-new-fill.operator");
  assert.ok(!fill.getElementById("p-waon-change").parentNode.getAttribute("class").includes("rg-part"), "?fill=1 has the part open");
  assert.match(text(fill.getElementById("p-waon-fill")), /Machine build3 .*Memory and CPUs 1 GiB and 0\.5/);
  const closed = parseDocument(String(await draw("resident-new", { params: {}, readOnly: true })));
  assert.equal(closed.querySelector("main").querySelectorAll("form").filter((f) => f.hasAttribute("data-action")).length, 0);
  assert.ok(text(closed.getElementById("p-waon-own")).includes(ALWAYS_ON_NEW_WORDS.readOnly));
});
