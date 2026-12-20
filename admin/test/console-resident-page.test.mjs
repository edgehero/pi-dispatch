import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { RESIDENTS_DRAW, RESIDENTS_PAIR_FILE, RESIDENTS_READ } from "./helpers/residents-goldens.mjs";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { createResidentEntryActions, residentEntryDigestOf, residentPartnersOf } from "../src/resident-plans.mjs";
import { lastFolderOf, readResidentLocal, readResidentsView, residentEntryText, residentNamedBy, residentThreadCounts } from "../src/residents-view.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { RESIDENT_AGENT_TEXT, RESIDENT_PAGE_REFUSAL_WORDS, residentDelete, residentStatusLine, residentViews } from "../src/console/panels/resident-page.mjs";
import { RESIDENT_PAGE_REFUSALS } from "@edgehero/pi-dispatch/resident-view";

// Issue #1359: an always-on automation's own page, the WorkResident card: Delete of a pair, its log on this machine, its
// entry with a path by its last folder, an agent token's counts, and its views.

const OP = { surface: "console", role: "operator" };

/** The pair fixture as a triggers file in a folder of its own, its planner, and its text read back. */
function pairWorld(file = RESIDENTS_PAIR_FILE) {
  const dir = tempDir("resident-pair-");
  const triggersPath = join(dir, "triggers.json");
  // Each folder in this world's own, as a deployment's are: an add (a delete's Undo among them) makes its folder.
  const residents = Object.fromEntries(Object.entries(file.residents).map(([name, entry]) => [name, { ...entry, folder: join(dir, "residents", name) }]));
  nodeFs.writeFileSync(triggersPath, triggersFileText([], { ...file, residents }));
  return { triggersPath, plans: createResidentEntryActions({ paths: { triggersPath }, now: () => NOW }), read: () => JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")).residents };
}

test("the entries that name one: labeler in its exchange and its messages, ops-desk in its messages; each left without the name and loading", () => {
  const block = RESIDENTS_PAIR_FILE.residents;
  const partners = residentPartnersOf(block, "triage");
  assert.deepEqual(partners.map((p) => [p.name, p.fields]), [["labeler", ["exchange", "messages"]], ["ops-desk", ["messages"]]]);
  assert.equal(partners[0].entry.exchange, undefined, "its exchange goes where it names triage");
  assert.equal(partners[0].entry.messages, undefined, "a messages left empty goes");
  assert.equal(partners[1].entry.messages, undefined);
  assert.deepEqual(residentPartnersOf(block, "archivist"), [], "one nobody names");
  // A partner that keeps other peers keeps them: only the name leaves its lists.
  const wider = residentPartnersOf({ ...block, "ops-desk": { ...block["ops-desk"], messages: { people: true, from: ["triage", "labeler"] } } }, "triage");
  assert.deepEqual(wider[1].entry.messages, { people: true, from: ["labeler"] });
  // The page reads the same from the loader's normalized entries.
  const loaded = parseTriggersDocument(triggersFileText([], RESIDENTS_PAIR_FILE), "/x/triggers.json").residents;
  assert.deepEqual(residentNamedBy(loaded, "triage"), [{ name: "labeler", fields: ["exchange", "messages"] }, { name: "ops-desk", fields: ["messages"] }]);
  assert.deepEqual(residentNamedBy(loaded, "archivist"), []);
});

test("Delete of a pair: a plain delete is refused in the planner's words; unpair takes it out of every entry that names it in one write, and its Undo puts all three back", async () => {
  const w = pairWorld();
  const before = w.read();
  const plain = await w.plans.preview("resident-delete", { name: "triage" }, OP);
  assert.equal(plain.status, 409);
  assert.match(plain.refusal, /^The triggers file would not load with this change \(resident "(labeler|ops-desk)": .*names "triage", which no entry of the block is\); nothing was written\.$/);
  const out = await w.plans.preview("resident-delete", { name: "triage", unpair: true }, OP);
  assert.equal(out.refusal, undefined, out.refusal);
  assert.equal(out.summary[0], "Delete triage, and take it out of 2 other entries");
  assert.ok(out.summary.includes("labeler's entry loses its exchange and its messages; ops-desk's loses its messages. Each stays, and no longer names triage."));
  assert.deepEqual(out.plan.partners, ["labeler", "ops-desk"]);
  assert.deepEqual(Object.keys(out.plan.inverseBody.partners).sort(), ["labeler", "ops-desk"]);
  assert.deepEqual(out.plan.inverseBody.partners.labeler.entry, before.labeler, "its Undo holds the entry as it was");
  const written = await w.plans.apply(out, OP);
  assert.equal(written.ok, true, JSON.stringify(written));
  const after = w.read();
  assert.equal(after.triage, undefined);
  assert.equal(after.labeler.exchange, undefined);
  assert.equal(after["ops-desk"].messages, undefined);
  assert.deepEqual(after.archivist, before.archivist, "one it did not name is as it was");
  parseTriggersDocument(nodeFs.readFileSync(w.triggersPath, "utf8"), w.triggersPath);
  // Its Undo, the add with partners: every entry back as it was.
  const undo = await w.plans.preview("resident-add", out.plan.inverseBody, OP);
  assert.equal(undo.refusal, undefined, undo.refusal);
  assert.equal(undo.summary[0], "Add triage, and put 2 other entries back as they were");
  assert.equal((await w.plans.apply(undo, OP)).ok, true);
  assert.deepEqual(w.read(), before, "all three back as they were");
});

test("Delete of a pair's Undo is refused where a partner changed since, and neither field is the Assistant's; unpair on one nobody names is a plain delete", async () => {
  const w = pairWorld();
  const out = await w.plans.preview("resident-delete", { name: "triage", unpair: true }, OP);
  assert.equal((await w.plans.apply(out, OP)).ok, true);
  // A person changes labeler after the delete: the Undo would write over that, so it is refused.
  const labeler = w.read().labeler;
  const edit = await w.plans.preview("resident-edit", { name: "labeler", purpose: "Labels, changed since", expectedDigest: residentEntryDigestOf(labeler) }, OP);
  assert.equal((await w.plans.apply(edit, OP)).ok, true);
  const undo = await w.plans.preview("resident-add", out.plan.inverseBody, OP);
  assert.equal(undo.status, 409);
  assert.match(undo.refusal, /^labeler's entry changed after the delete; nothing was written\./);
  // The Assistant can ask for neither.
  const chat = { ...OP, asked: { chat: "c1" } };
  for (const [op, body] of [["resident-delete", { name: "labeler", unpair: true }], ["resident-add", out.plan.inverseBody]]) {
    const refused = await w.plans.preview(op, body, chat);
    assert.equal(refused.status, 403, op);
    assert.match(refused.refusal, /only a person can/);
  }
  // Fields that go with the other op are refused, and unpair takes true alone.
  assert.match((await w.plans.preview("resident-edit", { name: "labeler", unpair: true }, OP)).refusal, /unpair goes with a delete/);
  assert.match((await w.plans.preview("resident-delete", { name: "labeler", partners: {} }, OP)).refusal, /partners goes with an add/);
  assert.match((await w.plans.preview("resident-delete", { name: "labeler", unpair: "yes" }, OP)).refusal, /unpair is true, or left out/);
  const alone = await w.plans.preview("resident-delete", { name: "archivist", unpair: true }, OP);
  assert.equal(alone.summary[0], "Delete resident archivist");
  assert.deepEqual(alone.plan.partners, []);
});

test("its History reads its segment logs on its own machine for an operator alone, the end of the newest or the one asked for, and none on another machine", () => {
  const dir = tempDir("resident-local-logs-");
  const triggersPath = join(dir, "triggers.json");
  nodeFs.writeFileSync(triggersPath, triggersFileText([], RESIDENTS_PAIR_FILE));
  const logsDir = join(dir, "logs");
  nodeFs.mkdirSync(join(logsDir, "residents"), { recursive: true });
  nodeFs.writeFileSync(join(logsDir, "residents", "triage.s41.log"), "old\n");
  nodeFs.writeFileSync(join(logsDir, "residents", "triage.s42.log"), "one\ntwo\n");
  const read = (over) => readResidentLocal({ name: "triage", triggersPath, logsDir, residentsDir: join(dir, "residents"), selfHost: "build3", operator: true, logs: true, now: NOW, ...over });
  const op = read();
  assert.deepEqual(op.logs, { segments: [{ segment: 42, size: 8 }, { segment: 41, size: 4 }], more: 0, current: 42, asked: null, shown: { segment: 42, lines: ["one", "two"], size: 8, cut: false } });
  assert.deepEqual(read({ logSegment: 41 }).logs.shown.lines, ["old"]);
  assert.equal(read({ logSegment: 7 }).logs.shown, null, "a segment not on this machine: none shown");
  assert.equal(read({ operator: false }).logs, undefined, "a viewer reads no log");
  assert.equal(read({ logs: false }).logs, undefined, "a page that draws none reads none");
  assert.equal(read({ selfHost: "mini1" }).logs, undefined, "another machine's files are not read here");
  assert.deepEqual(op.namedBy, [{ name: "labeler", fields: ["exchange", "messages"] }, { name: "ops-desk", fields: ["messages"] }]);
  assert.equal(read({ operator: false }).namedBy, undefined);
});

test("its entry as the file holds it: a path by its last folder, a secret by a marker, never its value", () => {
  const text = residentEntryText(JSON.stringify(RESIDENTS_PAIR_FILE), "triage");
  assert.match(text, /"folder": "…\/triage"/);
  assert.match(text, /"out": "…\/triage",\n\s+"in": "…\/labeler"/);
  assert.ok(!text.includes("/srv/"), "no whole path");
  assert.ok(!text.includes("op://"), "no secret's value");
  assert.equal(lastFolderOf("/srv/a/b/"), "…/b");
  assert.equal(lastFolderOf("plain"), "plain");
  assert.equal(lastFolderOf(5), 5);
});

test("an agent token's thread: counts by state and how many wait, never a word, a name or a party", () => {
  const records = [
    { id: "1", state: "queued", from: { kind: "person", by: "rob" }, to: "triage", text: "secret words" },
    { id: "2", state: "delivered", from: { kind: "person", by: "rob" }, to: "triage", text: "more" },
    { id: "3", state: "answered", from: { kind: "resident", name: "labeler" }, to: "triage", text: "x" },
    { id: "4", state: "future-state", from: { kind: "person", by: "lee" }, to: "triage", text: "y" },
  ];
  const c = residentThreadCounts({ ok: true, records, unreadable: 0 });
  assert.deepEqual(c, { state: "read", total: 4, waits: 2, counts: { queued: 1, delivered: 1, answered: 1, refused: 0, withdrawn: 0, expired: 0 } });
  assert.ok(!/rob|lee|labeler|secret/.test(JSON.stringify(c)));
  assert.deepEqual(residentThreadCounts({ error: "ETIMEDOUT" }), { state: "unknown" });
});

test("History's log held still: a live tick of ?log=hold reads no log and sends no log panel; Follow sends it each tick", async () => {
  const { RESIDENTS_DRAW: _d } = await import("./helpers/residents-goldens.mjs");
  const residents = await readResidentsView({ triggersPath: pairWorld().triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  let logs = 0;
  const deps = { now: () => NOW, fleet: { snapshot: async () => ({ queue: {}, residents }), parkedCount: async () => 0 }, residentLocal: async (name, opts) => (opts.logs ? logs++ : null, { block: "read", known: true, host: "build3", here: true, selfHost: "build3", logs: opts.logs ? { segments: [], more: 0, current: null, asked: null, shown: null } : undefined }) };
  const hold = parsePageQuery("resident-history", "name=triage&log=hold").query;
  const tick = await loadPageData("resident-history", hold, deps, { live: true });
  assert.equal(tick.residentLogHeld, true);
  assert.equal(logs, 0, "no log read on a held tick");
  const panels = await pagePanels("resident-history", { query: hold, session: { name: "ops", role: "operator" }, data: tick, readOnly: false });
  assert.ok(!panels.some((p) => p.id === "p-wrs2-log"), "the held panel stays as drawn");
  assert.ok(panels.some((p) => p.id === "p-wrs2-segments"));
  // The first load of a held page reads it, so it is drawn; a following one reads it on every tick.
  await loadPageData("resident-history", hold, deps, { role: "operator" });
  assert.equal(logs, 1);
  const follow = parsePageQuery("resident-history", "name=triage").query;
  const live = await loadPageData("resident-history", follow, deps, { live: true });
  assert.equal(logs, 2);
  assert.ok((await pagePanels("resident-history", { query: follow, session: { name: "ops", role: "operator" }, data: live, readOnly: false })).some((p) => p.id === "p-wrs2-log"));
  assert.match(parsePageQuery("resident-history", "name=triage&log=pause").refusal, /log must be follow or hold/);
  assert.match(parsePageQuery("resident-history", "name=triage&segment=0").refusal, /segment must be a segment's number/);
});

test("its views: Overview, Messages, Edit and History, Edit an operator's; an agent's status line says what it reads and may do, with no button", async () => {
  const view = (role, page) => String(residentViews({ role, query: { name: "triage" } }, page));
  assert.deepEqual([...view("operator", "resident-history").matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]), ["/automation/residents/triage", "/automation/residents/triage/messages", "/automation/residents/triage/edit", "/automation/residents/triage/history"]);
  assert.match(view("operator", "resident-history"), /<a href="\/automation\/residents\/triage\/history" aria-current="page">History<\/a>/);
  assert.doesNotMatch(view("viewer", "resident"), /\/edit/, "a viewer's views leave Edit out");
  const residents = await readResidentsView({ triggersPath: pairWorld().triggersPath, redis: {}, now: NOW, read: async () => RESIDENTS_READ });
  const agent = String(residentStatusLine({ role: "agent", now: NOW, query: { name: "triage" }, data: { snapshot: { residents } } }));
  assert.ok(agent.includes(RESIDENT_AGENT_TEXT.replace(/'/g, "&#39;")));
  const page = await renderPage("resident", { query: { name: "triage" }, session: { name: "bot", role: "agent" }, data: { now: NOW, env: {}, snapshot: { residents } }, readOnly: false });
  assert.doesNotMatch(String(page.html), /data-action="resident-/, "an agent's page holds no button");
  // Delete is an operator's on a console that takes changes, and reads which entries name it from the file.
  assert.equal(String(residentDelete({ role: "viewer", query: { name: "triage" }, data: {} })), "");
  assert.match(String(await RESIDENTS_DRAW["resident-history-alone.operator"]()), /<form class="act" data-action="resident-delete" autocomplete="off"><input type="hidden" name="name" value="archivist"><button class="btn btn--sm btn--danger" type="submit">Delete<\/button>/);
});

test("why a page is refused, in the card's words, one for each of the worker's reasons", () => {
  assert.deepEqual(Object.keys(RESIDENT_PAGE_REFUSAL_WORDS).sort(), [...RESIDENT_PAGE_REFUSALS].sort());
  assert.match(RESIDENT_PAGE_REFUSAL_WORDS["page-too-big"], /^past 64 KiB, and 8 KiB more for each question$/);
  assert.match(RESIDENT_PAGE_REFUSAL_WORDS["page-questions-too-many"], /^more than 50 questions on one page$/);
});
