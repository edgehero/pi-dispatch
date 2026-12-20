import assert from "node:assert/strict";
import { test } from "node:test";
import { FORGE_KINDS } from "@edgehero/pi-dispatch/triggers";
import { CHECK_ACTORS, CHECK_EVENTS, CHECK_FORGE_WORDS, CHECK_PR_AUTHORS, CHECK_REVIEW_BODIES, CHECK_REVIEW_STATES } from "../src/trigger-check.mjs";
import { loadPageData, renderPage } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import {
  ACTOR_WORDS, AUTHOR_WORDS, EVENT_CHECK_WORDS, EVENT_WORDS, FILE_CHECK_BODY_BYTES, FILE_CHECK_TEXT_BYTES, REVIEW_BODY_WORDS, REVIEW_STATE_WORDS,
  eventCheckParts, fileAnswerHtml, fileCheckAnswer, parseFileCheckInput, withoutPaths,
} from "../src/console/panels/event-check.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";

// Issue #1359: Check an event, the WorkEventCheck card. What these hold beside the goldens (`helpers/event-check-goldens.mjs`): the
// form's words against the check's own lists, the page's panels in the card's order for each role, the answer's parts, what a
// role reads of a whole-file check, and the script that fills the panels and sends a file.

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
const PANELS = ["p-wec-form", "p-wec-result", "p-wec-meet", "p-wec-others", "p-wec-never", "p-wec-file", "p-wec-checks", "p-wec-viewer"];
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

async function pageFor(role, { readOnly = false, never = { notes: [], untold: [] } } = {}) {
  const data = await loadPageData("trigger-check", {}, { now: () => NOW, fleet: { snapshot: async () => ({ readAt: NOW }), parkedCount: async () => 0 }, applies: { never: (snapshot, asked) => (never === "throws" ? (() => { throw new Error("unread"); })() : { ...never, asked }) } }, { role, readOnly });
  const rendered = await renderPage("trigger-check", { query: {}, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly });
  assert.equal(rendered.status, 200);
  return { data, page: String(rendered.html) };
}

test("the form's words are the check's own lists, each word for one value and every value worded", () => {
  const events = [...new Set(Object.values(CHECK_EVENTS).flat())];
  assert.deepEqual(Object.keys(EVENT_WORDS).sort(), events.sort());
  assert.deepEqual(Object.keys(ACTOR_WORDS), [...CHECK_ACTORS]);
  assert.deepEqual(Object.keys(AUTHOR_WORDS), [...CHECK_PR_AUTHORS]);
  assert.deepEqual(Object.keys(REVIEW_STATE_WORDS).sort(), [...CHECK_REVIEW_STATES].sort());
  assert.deepEqual(Object.keys(REVIEW_BODY_WORDS), [...CHECK_REVIEW_BODIES]);
  assert.deepEqual(Object.keys(CHECK_FORGE_WORDS), [...FORGE_KINDS]);
});

test("the page draws the card's panels in its order, a viewer's line for a viewer alone, and Never takes effect in the reader's role", async () => {
  for (const role of ["operator", "viewer"]) {
    const { data, page } = await pageFor(role);
    const at = PANELS.map((id) => page.indexOf(`id="${id}" data-panel`));
    assert.ok(at.every((i) => i > 0), `${role}: every panel`);
    assert.deepEqual([...at].sort((a, b) => a - b), at, `${role}: in the card's order`);
    assert.equal(data.never.asked, role, "the never list is read for the page's role");
    assert.equal(page.includes(EVENT_CHECK_WORDS.viewerSays), role === "viewer");
    assert.ok(page.includes("<h1>Automations</h1>") && page.includes('<span aria-current="page">Check an event</span>'), "the section's title, the view in the crumbs");
    // The second view of Automations, after the list it checks.
    assert.match(page, /<a href="\/automation">All<\/a><a href="\/automation\/check" aria-current="page">Check an event<\/a>/);
    assert.ok(page.includes(EVENT_CHECK_WORDS.neverNone));
  }
  // Every control is drawn disabled, so without the script nothing can be sent into the address bar.
  const { page } = await pageFor("operator");
  const form = page.slice(page.indexOf("<form class=\"wf-stack\" data-trigger-check"), page.indexOf("</form>", page.indexOf("data-trigger-check")));
  const controls = [...form.matchAll(/<(select|input|textarea|button)\b[^>]*>/g)].map(([tag]) => tag);
  assert.ok(controls.length >= 14 && controls.every((tag) => / disabled[ >]/.test(tag)), controls.filter((tag) => !/ disabled[ >]/.test(tag)).join("\n"));
  // A reader that throws, or none, is said as not read, never as nothing.
  assert.ok((await pageFor("viewer", { never: "throws" })).page.includes(EVENT_CHECK_WORDS.neverUnread));
});

test("the answer's parts: the winner left out of The others and counted beside them, its rule to open, and a refusal that judges none", () => {
  const rules = [{ index: 0, row: 1, name: "Tidy", status: "not-applicable", reason: "different-source", sentence: "s", why: "a schedule starts it" }, { index: 1, row: 2, status: "matched", reason: "matched", sentence: "s", flow: "fix", why: "it would start" }, { index: 2, row: 3, flow: "fix", status: "shadowed", reason: "earlier-match", sentence: "s", why: "rule 2 takes it first" }];
  const parts = eventCheckParts({ matched: { index: 1, row: 2, route: "start", flow: "fix" }, rules }, { role: "viewer" });
  assert.match(parts.result, /<b>Rule 2<\/b>, and it would run the skill <b>fix<\/b>/);
  assert.equal(parts.othersSub, "2");
  assert.ok(!parts.others.includes("it would start"), "the winner is no other");
  assert.match(parts.others, /<span class="code">fix<\/span><\/td><td>rule 2 takes it first/);
  assert.match(parts.open, /href="\/automation\/triggers\/2">Open rule 2</);
  // A rule that runs a command says the command, never a skill.
  assert.match(eventCheckParts({ matched: { index: 1, row: 2, route: "start", command: "reconcile" }, rules }).result, /it would run the command <b>reconcile<\/b>/);
  assert.match(parts.meet, new RegExp(EVENT_CHECK_WORDS.meetUnread));
  // No winner: an operator is offered a new automation, a viewer is not.
  assert.match(eventCheckParts({ matched: null, rules }, { role: "operator" }).result, /New automation for this event/);
  assert.ok(!eventCheckParts({ matched: null, rules }, { role: "viewer" }).result.includes("New automation"));
  // A refusal: its sentence, nothing judged, no rule to open.
  const refused = eventCheckParts({ refusal: { code: "input-invalid", sentence: "repository must be a forge repository path of at most 200 characters." } });
  assert.match(refused.result, /It could not be checked/);
  assert.match(refused.others, /No rule was judged/);
  assert.equal(refused.open, "");
  assert.match(eventCheckParts({ refusal: { code: "triggers-unavailable", sentence: "x" } }).result, /The triggers file does not load.*href="#p-wec-file"/s);
});

test("a whole-file check's body is closed and bounded before anything reads it, and its refusals quote nothing of it", () => {
  assert.deepEqual(parseFileCheckInput({ text: "{}" }), { text: "{}" });
  for (const body of [null, [], {}, { text: "" }, { text: " \n " }, { text: 1 }, { text: "{}", path: "/etc/passwd" }]) assert.ok(typeof parseFileCheckInput(body).refusal === "string", JSON.stringify(body));
  // Bytes, as the server reads them: a letter of two bytes counts twice.
  assert.ok(parseFileCheckInput({ text: "a".repeat(FILE_CHECK_TEXT_BYTES) }).text);
  assert.match(parseFileCheckInput({ text: "é".repeat(FILE_CHECK_TEXT_BYTES / 2) + "a" }).refusal, /larger than 1 MiB/);
  assert.ok(FILE_CHECK_BODY_BYTES >= 2 * FILE_CHECK_TEXT_BYTES, "a file's JSON string fits the body");
  assert.ok(!parseFileCheckInput({ text: "{}", secret: "marker" }).refusal.includes("marker"));
});

test("a loader's words keep no host path: every absolute path is cut to its last name, and nothing else is touched", () => {
  assert.equal(withoutPaths("triggers file is not valid JSON: /srv/pi/triggers.json (Unexpected end)"), "triggers file is not valid JSON: .../triggers.json (Unexpected end)");
  assert.equal(withoutPaths('PI_TRIGGERS_FILE is "/srv/pi/t.json" here: make them agree.'), 'PI_TRIGGERS_FILE is ".../t.json" here: make them agree.');
  assert.equal(withoutPaths("cron trigger \"n\": run.folder does not exist: /srv/site/one."), "cron trigger \"n\": run.folder does not exist: .../one.");
  assert.equal(withoutPaths("C:\\deploy\\triggers.json is refused"), ".../triggers.json is refused");
  for (const kept of ["see https://github.com/acme/web/settings", "a pattern 0 */2 * * *", "on 2026/12/20", "rule 1/2"]) assert.equal(withoutPaths(kept), kept);
});

test("what a role reads of a whole-file check: a person every reason with its paths cut, an agent which services take it and the counts", () => {
  const judged = {
    result: { ok: false, readers: ["worker", "receiver", "poller"], refusals: [{ readers: ["worker"], reason: "cron trigger \"n\": run.folder does not exist: /srv/private-folder" }], counts: { triggers: 3, cron: 1, forge: 2, watch: 0 }, off: [{ index: 2, type: "label" }], notes: ["the worker here reads /srv/pi/x"] },
    never: { notes: [{ reason: "earlier-rule", index: 1, title: "An earlier rule always takes it", sentence: "Rule 2 never starts: rule 1 is earlier." }], untold: [] },
    problem: null,
  };
  const viewer = fileCheckAnswer(judged, { role: "viewer" });
  assert.equal(viewer.refusals[0].reason, "cron trigger \"n\": run.folder does not exist: .../private-folder");
  assert.deepEqual(viewer.notes, ["the worker here reads .../x"]);
  assert.equal(viewer.counts.off, 1);
  assert.equal(viewer.never.notes.length, 1);
  const agent = fileCheckAnswer(judged, { role: "agent" });
  assert.deepEqual(agent.refusals, [{ readers: ["worker"], reason: null }]);
  assert.deepEqual(agent.notes, []);
  assert.equal(agent.never, null);
  assert.equal(agent.counts.triggers, 3);
  const drawn = String(fileAnswerHtml(agent));
  assert.match(drawn, /<b>The worker<\/b> refuses it\./);
  assert.ok(!drawn.includes("private-folder"));
  assert.match(fileCheckAnswer({ result: null, problem: "PI_MAX_COST_USD is \"8\" in this shell and \"9\" in /srv/pi/.env" }, { role: "viewer" }).problem, /in \.\.\.\/\.env/);
  assert.doesNotMatch(fileCheckAnswer({ result: null, problem: "x /srv/pi/.env" }, { role: "agent" }).problem, /srv|\.env/);
});

test("the script arms the form, fills the three panels from one answer, and puts them back when the description changes", async () => {
  const { page } = await pageFor("operator");
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/check" });
  const form = w.document.querySelector("form[data-trigger-check]");
  const field = (n) => form.querySelector(`[name="${n}"]`);
  assert.equal(field("repository").disabled, false, "armed");
  assert.equal(field("comment").disabled, true, "a field this event does not ask stays off");
  assert.equal(form.querySelector('[data-check-field="comment"]').hidden, true);
  w.type(field("repository"), "acme/billing");
  field("labels").value = "pi:fix-billing";
  w.submit(form);
  const call = w.fetch.calls[0];
  assert.equal(call.url, "/api/trigger-check");
  assert.deepEqual(call.body, { forge: "github", repository: "acme/billing", event: "issue-labeled", actor: "write", labels: ["pi:fix-billing"] });
  const part = (name) => w.document.querySelector(`[data-event-check-part="${name}"]`);
  const first = { meet: part("meet").innerHTML, others: part("others").innerHTML };
  call.answer(200, { html: "<p>old</p>", parts: { result: "<p>Rule 7 would start</p>", meet: "<p>Where: refused now</p>", others: "<p>2 others</p>", othersSub: "2", open: '<a class="link" href="/automation/triggers/7">Open rule 7</a>' } });
  await flush();
  assert.match(part("result").textContent, /Rule 7 would start/);
  assert.match(part("meet").textContent, /refused now/);
  assert.equal(part("others-sub").textContent, "2");
  assert.equal(part("open").querySelector("a").getAttribute("href"), "/automation/triggers/7");
  assert.equal(w.document.activeElement, part("result"));
  // Another description: the answer no longer holds, and each panel is as the page drew it.
  w.type(field("repository"), "acme/web");
  form.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(part("meet").innerHTML, first.meet);
  assert.equal(part("others").innerHTML, first.others);
  assert.match(part("result").textContent, /Check this description/);
  assert.deepEqual(w.history.states, []);
});

test("the whole-file check sends the box's text in a POST body alone, refuses one too large before sending, and reads a chosen file", async () => {
  const { page } = await pageFor("viewer");
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/check" });
  const form = w.document.querySelector("form[data-triggers-file-check]");
  const box = form.querySelector('textarea[name="text"]');
  const answer = form.querySelector("[data-triggers-file-answer]");
  assert.equal(box.disabled, false);
  w.submit(form);
  assert.equal(w.fetch.calls.length, 0, "nothing to send");
  assert.match(answer.textContent, /Paste a triggers file/);
  box.value = "é".repeat(FILE_CHECK_TEXT_BYTES / 2 + 1);
  w.submit(form);
  assert.equal(w.fetch.calls.length, 0, "refused by its bytes before it is sent");
  assert.match(answer.textContent, /larger than 1 MiB/);
  box.value = '{ "triggers": [] }';
  w.submit(form);
  w.submit(form);
  assert.equal(w.fetch.calls.length, 1, "one check at a time");
  assert.equal(w.fetch.calls[0].url, "/api/triggers-file-check");
  assert.deepEqual(w.fetch.calls[0].body, { text: '{ "triggers": [] }' });
  assert.equal(w.fetch.calls[0].init.headers["x-console-as"], "watcher.viewer");
  w.fetch.calls[0].answer(200, { html: '<div class="wf-kept" role="status"><p class="wf-h4">All 3 services take it</p></div>' });
  await flush();
  assert.match(answer.textContent, /All 3 services take it/);
  assert.equal(box.value, '{ "triggers": [] }', "the file stays in the box");
  // A chosen file is read in the browser, put in the box and checked; one too large is not read at all.
  const pick = form.querySelector('input[type="file"]');
  let clicked = 0;
  pick.addEventListener("click", () => clicked++);
  form.querySelector("[data-file-choose]").click();
  assert.equal(clicked, 1);
  pick.files = [{ size: FILE_CHECK_TEXT_BYTES + 1, text: () => { throw new Error("read"); } }];
  pick.dispatchEvent(new Event("change", { bubbles: true }));
  assert.match(answer.textContent, /so it was not read/);
  pick.files = [{ size: 30, text: async () => '{ "version": 21, "triggers": [] }' }];
  pick.dispatchEvent(new Event("change", { bubbles: true }));
  await flush();
  assert.equal(box.value, '{ "version": 21, "triggers": [] }');
  assert.deepEqual(w.fetch.calls[1].body, { text: '{ "version": 21, "triggers": [] }' });
  w.fetch.calls[1].answer(413, {});
  await flush();
  assert.match(answer.textContent, /too large to send/);
  assert.deepEqual(w.history.states, []);
});
