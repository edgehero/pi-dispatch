// Issue #1192: pins on the console: Overview's Pinned row, Pin or Pinned beside a kept file, and an agent's copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PINS_DESIGN_CSS, PINS_CSS, PINNED_CSS } from "../src/console/artifact-css.mjs";
import { PAGE_CSS } from "../src/console/page-css.mjs";
import { PAGE_READS } from "../src/console/pages.mjs";
import { PINS_UNREAD_TEXT, overviewPins, pinControl } from "../src/console/panels/pins.mjs";
import { agentPins, agentReadProjection } from "../src/agent-read.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { OVERVIEW_PINS } from "./helpers/residents-goldens.mjs";

const view = (role, pins, readOnly = false) => ({ role, readOnly, data: { pins }, query: {}, now: 0 });
const text = (h) => String(h);

test("the Pinned row: each pin by its kind, who pinned it, Open, and Unpin for an operator alone; an agent's row draws no file; nothing where nothing is pinned (#1192)", () => {
  const op = text(overviewPins(view("operator", OVERVIEW_PINS)));
  assert.match(op, /4 of 8, the same on every console/);
  assert.equal((op.match(/<iframe /g) ?? []).length, 3, "the page, the text and the report: each in the sealed frame");
  assert.ok(!/allow-same-origin/.test(op));
  assert.match(op, /data-src="\/api\/artifact\/frame\?resident=triage&amp;name=decisions\.html&amp;host=build3" sandbox="allow-scripts"/);
  assert.doesNotMatch(op, /<iframe[^>]* src=/, "loaded by the script, after its message listener");
  assert.match(op, /<img class="ap-img" src="\/api\/artifact\?id=gh-9575&amp;name=after\.png&amp;host=mini1" alt="after\.png" loading="lazy">/);
  assert.match(op, /Follows its latest copy\. Pinned by triage itself, /);
  assert.match(op, /That one file, until its host&#39;s retention removes it\. Pinned by an agent, ops-bot, /);
  assert.equal((op.match(/data-action="artifact-unpin"/g) ?? []).length, 4);
  assert.match(op, /name="pin" value="resident\|build3\|triage\|decisions\.html"/);
  for (const role of ["viewer"]) assert.doesNotMatch(text(overviewPins(view(role, OVERVIEW_PINS))), /artifact-unpin/, role);
  assert.doesNotMatch(text(overviewPins(view("operator", OVERVIEW_PINS, true))), /artifact-unpin/, "a read-only console unpins nothing");
  const agent = text(overviewPins(view("agent", OVERVIEW_PINS)));
  assert.doesNotMatch(agent, /<iframe|<img|\/api\/artifact|Open/, "an agent's row reads no file");
  assert.match(agent, /decisions\.html/);
  assert.equal(text(overviewPins(view("operator", { pins: [], unreadable: 0 }))), "");
  assert.equal(text(overviewPins(view("operator", undefined))), "");
  assert.match(text(overviewPins(view("operator", { unread: "ETIMEDOUT" }))), new RegExp(PINS_UNREAD_TEXT.replace(/[().?]/g, "\\$&")));
  assert.match(text(overviewPins(view("operator", { pins: OVERVIEW_PINS.pins, unreadable: 2 }))), /2 stored pins could not be read, and are not drawn\./);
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
  assert.equal(pinControl(view("operator", OVERVIEW_PINS), { ...where, host: null }), null, "a host not known pins nothing");
});

test("an agent's copy: each pin's id, place, kind and the role that pinned it, never who by name (#1192)", () => {
  const got = agentReadProjection(OVERVIEW_PINS, "pins");
  assert.deepEqual(got.pins[0], { id: "resident|build3|triage|decisions.html", kind: "resident", host: "build3", subject: "triage", name: "decisions.html", type: "text/plain", by: { role: "resident" }, at: OVERVIEW_PINS.pins[0].at });
  assert.ok(got.pins.every((p) => !("who" in p.by)));
  assert.deepEqual(agentPins({ unread: "ETIMEDOUT" }), { unread: "unread" });
  assert.equal(agentPins("x"), undefined);
});

test("the pins are read where they are drawn, and the row's rules are the OverviewPins card's own (#1192)", () => {
  for (const page of ["overview", "run", "resident", "artifact"]) assert.ok(PAGE_READS[page].includes("pins"), page);
  const source = readFileSync(new URL("../../design/system/components/OverviewPins/preview.html", import.meta.url), "utf8");
  const reference = /<style>([\s\S]*?)<\/style>/.exec(source)?.[1] ?? "";
  for (const rule of PINS_DESIGN_CSS.trim().split("\n")) assert.ok(reference.includes(rule), `on the card: ${rule}`);
  assert.ok(PAGE_CSS.overview.includes(PINS_CSS));
  assert.ok(PAGE_CSS.run.includes(PINNED_CSS) && PAGE_CSS.resident.includes(PINNED_CSS));
});

test("Overview is drawn Not live where its pins could not be read, and live where they were (#1192)", () => {
  const snapshot = {};
  assert.equal(dataUnread({ snapshot, pins: OVERVIEW_PINS }, "overview", "operator"), false);
  assert.equal(dataUnread({ snapshot, pins: { unread: "ETIMEDOUT" } }, "overview", "operator"), true);
  assert.equal(dataUnread({ snapshot, pins: { unread: "ETIMEDOUT" } }, "overview", "viewer"), true);
});
