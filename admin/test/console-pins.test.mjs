// Issue #1192: pins on the console: Home's Pinned (#1356), Pin or Pinned beside a kept file, and an agent's copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PINNED_CSS } from "../src/console/artifact-css.mjs";
import { PAGE_CSS } from "../src/console/page-css.mjs";
import { PAGE_READS } from "../src/console/pages.mjs";
import { PINS_UNREAD_TEXT, pinControl } from "../src/console/panels/pins.mjs";
import { homePins } from "../src/console/panels/home.mjs";
import { agentPins, agentReadProjection } from "../src/agent-read.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { OVERVIEW_PINS } from "./helpers/residents-goldens.mjs";

const view = (role, pins, readOnly = false) => ({ role, readOnly, data: { pins }, query: {}, now: 0 });
const text = (h) => String(h);

test("Home's Pinned: each pin by its kind, who pinned it, Open, and Unpin for an operator alone; an agent's row draws no file; nothing where nothing is pinned (#1192)", () => {
  const op = text(homePins(view("operator", OVERVIEW_PINS)));
  assert.match(op, /4 of 8, the same on every console/);
  assert.equal((op.match(/<iframe /g) ?? []).length, 3, "the page, the text and the report: each in the sealed frame");
  assert.ok(!/allow-same-origin/.test(op));
  assert.match(op, /data-src="\/api\/artifact\/frame\?resident=triage&amp;name=decisions\.html&amp;host=build3" sandbox="allow-scripts"/);
  assert.doesNotMatch(op, /<iframe[^>]* src=/, "loaded by the script, after its message listener");
  assert.match(op, /<span class="pin__f"><img src="\/api\/artifact\?id=gh-9575&amp;name=after\.png&amp;host=mini1" alt="after\.png" loading="lazy"><\/span>/);
  // Issue #1356: the WorkHome card's row: who pinned it and where, then what the pin follows.
  assert.match(op, /Pinned by triage itself, build3\. Follows its latest copy\./);
  assert.match(op, /Pinned by an agent, ops-bot, mini1\. That one file, until its machine&#39;s retention removes it\./);
  assert.equal((op.match(/data-action="artifact-unpin"/g) ?? []).length, 4);
  assert.match(op, /name="pin" value="resident\|build3\|triage\|decisions\.html"/);
  for (const role of ["viewer"]) assert.doesNotMatch(text(homePins(view(role, OVERVIEW_PINS))), /artifact-unpin/, role);
  assert.doesNotMatch(text(homePins(view("operator", OVERVIEW_PINS, true))), /artifact-unpin/, "a read-only console unpins nothing");
  const agent = text(homePins(view("agent", OVERVIEW_PINS)));
  assert.doesNotMatch(agent, /<iframe|<img|\/api\/artifact|Open|Download/, "an agent's row reads no file");
  assert.match(agent, /decisions\.html/);
  // Issue #1356: every panel keeps its place; nothing pinned is said.
  assert.match(text(homePins(view("operator", { pins: [], unreadable: 0 }))), /<h2>Pinned<\/h2><\/div><p class="wf-sys__l">Nothing is pinned\./);
  assert.equal(text(homePins(view("operator", undefined))), "");
  assert.match(text(homePins(view("operator", { unread: "ETIMEDOUT" }))), new RegExp(PINS_UNREAD_TEXT.replace(/[().?]/g, "\\$&")));
  assert.match(text(homePins(view("operator", { pins: OVERVIEW_PINS.pins, unreadable: 2 }))), /2 stored pins could not be read, and are not drawn\./);
});

test("Pin beside a kept file for an operator, Pinned where the pins hold it, nothing for a viewer or where the pins were not read (#1192)", () => {
  const where = { kind: "run", host: "mini1", subject: "gh-9575", name: "after.png" };
  assert.match(text(pinControl(view("operator", OVERVIEW_PINS), where)), /<span class="ap-pinned">.*Pinned<\/span>/);
  const pin = text(pinControl(view("operator", OVERVIEW_PINS), { ...where, name: "new.html" }));
  assert.match(pin, /data-action="artifact-pin"/);
  assert.match(pin, /name="id" value="gh-9575"/);
  assert.match(pin, /name="name" value="new\.html"/);
  assert.match(pin, /name="host" value="mini1"/);
  assert.match(text(pinControl(view("operator", OVERVIEW_PINS), { kind: "resident", host: "build3", subject: "triage", name: "other.html" })), /name="resident" value="triage"/);
  assert.equal(pinControl(view("viewer", OVERVIEW_PINS), { ...where, name: "new.html" }), null);
  assert.match(text(pinControl(view("viewer", OVERVIEW_PINS), where)), /Pinned/, "a viewer sees what is pinned");
  assert.equal(pinControl(view("operator", { unread: "x" }), where), null);
  assert.equal(pinControl(view("operator", OVERVIEW_PINS), { ...where, host: null }), null, "a machine not known pins nothing");
});

test("an agent's copy: each pin's id, place, kind and the role that pinned it, never who by name (#1192)", () => {
  const got = agentReadProjection(OVERVIEW_PINS, "pins");
  assert.deepEqual(got.pins[0], { id: "resident|build3|triage|decisions.html", kind: "resident", host: "build3", subject: "triage", name: "decisions.html", type: "text/plain", by: { role: "resident" }, at: OVERVIEW_PINS.pins[0].at });
  assert.ok(got.pins.every((p) => !("who" in p.by)));
  assert.deepEqual(agentPins({ unread: "ETIMEDOUT" }), { unread: "unread" });
  assert.equal(agentPins("x"), undefined);
});

test("the pins are read where they are drawn, and Home draws them in the WorkHome card's rows (#1192, #1356)", () => {
  for (const page of ["overview", "run", "resident", "artifact"]) assert.ok(PAGE_READS[page].includes("pins"), page);
  const card = readFileSync(new URL("../../design/system/components/WorkHome/preview.html", import.meta.url), "utf8");
  for (const cls of ['<ul class="pins">', '<li class="pin pin--page">', '<span class="pin__f"']) assert.ok(card.includes(cls), `on the card: ${cls}`);
  // The console's own: the sealed frame and the image fill the card's frame.
  assert.ok(PAGE_CSS.overview.includes(".pin__if{display:block;width:calc(100% - 3px);height:calc(100% - 3px);margin:1.5px;border:0;border-radius:6.5px;background:#fff}"));
  assert.ok(PAGE_CSS.run.includes(PINNED_CSS) && PAGE_CSS.resident.includes(PINNED_CSS));
});

test("Overview is drawn Not live where its pins could not be read, and live where they were (#1192)", () => {
  // Issue #1356: Home's lanes, read whole, so the pins alone decide.
  const snapshot = { work: { read: "whole", lanes: {}, items: [], projects: 0, byItem: {} } };
  assert.equal(dataUnread({ snapshot, pins: OVERVIEW_PINS }, "overview", "operator"), false);
  assert.equal(dataUnread({ snapshot, pins: { unread: "ETIMEDOUT" } }, "overview", "operator"), true);
  assert.equal(dataUnread({ snapshot, pins: { unread: "ETIMEDOUT" } }, "overview", "viewer"), true);
});
