// Issue #1192: pins on the console: Home's Pinned (#1356), Pin or Pinned beside a kept file, and an agent's copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PINNED_CSS } from "../src/console/artifact-css.mjs";
import { PAGE_CSS } from "../src/console/page-css.mjs";
import { PAGE_READS, loadPageData } from "../src/console/pages.mjs";
import { PIN_CHECK_EVERY_MS, makePinChecks } from "../src/console/pin-checks.mjs";
import { PINS_UNREAD_TEXT, pinControl } from "../src/console/panels/pins.mjs";
import { homePins } from "../src/console/panels/home.mjs";
import { keptPins } from "../src/console/panels/kept.mjs";
import { agentPins, agentReadProjection } from "../src/agent-read.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { OVERVIEW_PINS, OVERVIEW_PINS_GONE } from "./helpers/residents-goldens.mjs";

const view = (role, pins, readOnly = false) => ({ role, readOnly, data: { pins }, query: {}, now: 0 });
const text = (h) => String(h);

test("Home's Pinned: a small picture of each with its name; who pinned it on hover; Unpin on All kept pages, for an operator alone; an agent's row draws no file; nothing where nothing is pinned (#1192, #1706)", () => {
  const op = text(homePins(view("operator", OVERVIEW_PINS)));
  assert.equal((op.match(/<iframe /g) ?? []).length, 3, "the page, the text and the report: each in the sealed frame");
  assert.ok(!/allow-same-origin/.test(op));
  assert.match(op, /data-src="\/api\/artifact\/frame\?resident=triage&amp;name=decisions\.html&amp;host=build3" sandbox="allow-scripts"/);
  assert.doesNotMatch(op, /<iframe[^>]* src=/, "loaded by the script, after its message listener");
  assert.match(op, /<span class="pn__f"><img src="\/api\/artifact\?id=gh-9575&amp;name=after\.png&amp;host=mini1" alt="" loading="lazy"><\/span><a class="pn__n"[^>]*>after\.png<\/a>/, "its name is the link beside it");
  // Issue #1356: who pinned it and where, then what the pin follows.
  assert.match(op, /title="Pinned by triage itself, build3\. Follows its latest copy\./);
  assert.match(op, /title="Pinned by an agent, ops-bot, mini1\. That one file, until its machine&#39;s retention removes it\./);
  assert.match(op, /<a class="link" href="\/runs\/kept-pages#p-wklc-xpins">All kept pages<\/a>/);
  // The page that has Unpin, and says the same of each.
  const kept = text(keptPins(view("operator", OVERVIEW_PINS)));
  assert.equal((kept.match(/data-action="artifact-unpin"/g) ?? []).length, 4);
  assert.match(kept, /name="pin" value="resident\|build3\|triage\|decisions\.html"/);
  assert.match(kept, /Pinned by triage itself/);
  for (const draw of [homePins, keptPins]) {
    assert.doesNotMatch(text(draw(view("viewer", OVERVIEW_PINS))), /artifact-unpin/);
    assert.doesNotMatch(text(draw(view("operator", OVERVIEW_PINS, true))), /artifact-unpin/, "a read-only console unpins nothing");
  }
  const agent = text(homePins(view("agent", OVERVIEW_PINS)));
  assert.doesNotMatch(agent, /<iframe|<img|\/api\/artifact|Download/, "an agent's row reads no file");
  assert.match(agent, /decisions\.html/);
  assert.equal(text(homePins(view("operator", { pins: [], unreadable: 0 }))), "", "with nothing pinned Home has no such card");
  assert.equal(text(homePins(view("operator", undefined))), "");
  assert.match(text(homePins(view("operator", { unread: "ETIMEDOUT" }))), new RegExp(PINS_UNREAD_TEXT.replace(/[().?]/g, "\\$&")));
  assert.match(text(homePins(view("operator", { pins: OVERVIEW_PINS.pins, unreadable: 2 }))), /2 stored pins could not be read, and are not drawn\./);
});

test("a pin whose machine no longer has the file says so, with no frame and no link to it, and can still be unpinned (#1356)", () => {
  const rows = text(homePins(view("operator", OVERVIEW_PINS_GONE))).split("<li").slice(1);
  for (const row of rows.slice(0, 2)) { assert.match(row, /^ class="pn--gone">.*No longer kept/s); assert.doesNotMatch(row, /<iframe|<img|<a |\/api\/artifact/); }
  assert.match(rows[0], /it shows again when the automation writes this page\./);
  assert.match(rows[1], /its machine does not have the file any more\./);
  for (const row of rows.slice(2)) assert.doesNotMatch(row, /No longer kept/);
  assert.equal((text(keptPins(view("operator", OVERVIEW_PINS_GONE))).match(/data-action="artifact-unpin"/g) ?? []).length, OVERVIEW_PINS_GONE.pins.length);
});

test("whether a pinned file is kept is asked by a person's own load alone, not waited for, one round at a time, and not again for ten minutes (#1356)", async () => {
  let at = 1_000_000; const asked = []; const answers = new Map(); let release = null;
  const [a, b] = OVERVIEW_PINS.pins;
  const checks = makePinChecks({ now: () => at, entryOf: (q) => { asked.push(q); return new Promise((resolve, reject) => { release = () => { const got = answers.get(q.name); if (got instanceof Error) reject(got); else resolve(got); }; }); } });
  const read = { pins: [a, b], unreadable: 0 };
  const settle = async () => { while (release) { const go = release; release = null; go(); await new Promise((r) => setImmediate(r)); } await checks.settled(); };
  // A live tick starts nothing.
  assert.deepEqual(checks.mark(read), read);
  assert.deepEqual(asked, []);
  // A person's load is answered at once, and a second load beside it starts no second round.
  answers.set(a.name, { state: "missing", host: a.host }); answers.set(b.name, { state: "kept", host: b.host });
  assert.deepEqual(checks.mark(read, { ask: true }), read);
  checks.mark(read, { ask: true });
  await settle();
  assert.deepEqual(asked, [a, b].map((p) => ({ ...(p.kind === "run" ? { id: p.subject } : { resident: p.subject }), name: p.name, host: p.host })));
  assert.deepEqual(checks.mark(read).pins.map((p) => p.gone === true), [true, false], "a live tick draws what was learned");
  // Ten minutes on: no answer, and another machine's word, change nothing that was known; its machine's own word does.
  at += PIN_CHECK_EVERY_MS - 1; checks.mark(read, { ask: true }); assert.equal(asked.length, 2, "not yet");
  at += 1; answers.set(a.name, new Error("no answer")); answers.set(b.name, { state: "missing", host: "another" });
  checks.mark(read, { ask: true }); await settle();
  assert.deepEqual(checks.mark(read).pins.map((p) => p.gone === true), [true, false]);
  at += PIN_CHECK_EVERY_MS; answers.set(a.name, { state: "kept", host: a.host }); answers.set(b.name, { state: "elsewhere", host: b.host });
  checks.mark(read, { ask: true }); await settle();
  assert.deepEqual(checks.mark(read).pins.map((p) => p.gone === true), [false, false], "and one that is there again is drawn again");
  assert.deepEqual(checks.mark({ unread: "ETIMEDOUT" }, { ask: true }), { unread: "ETIMEDOUT" });
});

test("Home starts the look on a person's load, never on a live tick and never for an agent (#1356)", async () => {
  const calls = [];
  const deps = { now: 1_000_000, pins: { read: async () => OVERVIEW_PINS }, pinChecks: { mark: (read, opts) => { calls.push(opts); return { ...read, marked: true }; } } };
  assert.equal((await loadPageData("overview", {}, deps, { role: "operator" })).pins.marked, true);
  await loadPageData("overview", {}, deps, { role: "viewer", live: true });
  await loadPageData("overview", {}, deps, { role: "agent" });
  assert.deepEqual(calls, [{ ask: true }, { ask: false }]);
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

test("the pins are read where they are drawn, and Home draws them in the WorkHomeCalm card's rows (#1192, #1356, #1706)", () => {
  for (const page of ["overview", "run", "resident", "artifact"]) assert.ok(PAGE_READS[page].includes("pins"), page);
  const card = readFileSync(new URL("../../design/system/components/WorkHomeCalm/preview.html", import.meta.url), "utf8");
  assert.ok(card.includes('<ul class="pn">'), "on the card");
  const drawn = readFileSync(new URL("./fixtures/console/panels/overview-pins-gone.operator.html", import.meta.url), "utf8");
  for (const cls of ['<ul class="pn">', '<li class="pn--gone">', '<span class="pn__f">']) assert.ok(drawn.includes(cls), `on Home: ${cls}`);
  assert.ok(PAGE_CSS.run.includes(PINNED_CSS) && PAGE_CSS.resident.includes(PINNED_CSS));
});

test("Overview is drawn Not live where its pins could not be read, and live where they were (#1192)", () => {
  // Issue #1356: Home's lanes, read whole, so the pins alone decide.
  const snapshot = { work: { read: "whole", lanes: {}, items: [], projects: 0, byItem: {} } };
  assert.equal(dataUnread({ snapshot, pins: OVERVIEW_PINS }, "overview", "operator"), false);
  assert.equal(dataUnread({ snapshot, pins: { unread: "ETIMEDOUT" } }, "overview", "operator"), true);
  assert.equal(dataUnread({ snapshot, pins: { unread: "ETIMEDOUT" } }, "overview", "viewer"), true);
});
