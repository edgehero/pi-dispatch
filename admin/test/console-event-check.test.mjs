import assert from "node:assert/strict";
import { test } from "node:test";
import { FORGE_KINDS } from "@edgehero/pi-dispatch/triggers";
import { CHECK_ACTORS, CHECK_EVENTS, CHECK_FORGE_WORDS, CHECK_PR_AUTHORS, CHECK_REVIEW_BODIES, CHECK_REVIEW_STATES } from "../src/trigger-check.mjs";
import { loadPageData, renderPage } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import * as eventCheck from "../src/console/panels/event-check.mjs";
import {
  ACTOR_WORDS, AUTHOR_WORDS, CONSOLE_REFUSALS, EVENT_CHECK_WORDS, EVENT_WORDS, FILE_CHECK_BODY_BYTES, FILE_CHECK_TEXT_BYTES, FILE_FOLD_ID, REVIEW_BODY_WORDS, REVIEW_STATE_WORDS, SETTING_WORDS,
  eventCheckParts, fileAnswerHtml, fileCheckAnswer, inConsoleWords, parseFileCheckInput, withoutPaths,
} from "../src/console/panels/event-check.mjs";
import * as triggersCli from "@edgehero/pi-dispatch/triggers-cli";
import { TRIGGERS_CHECK_ENV_KEYS } from "../../worker/src/triggers-check.mjs";
import { NEVER_ENV_KEYS } from "../../worker/src/never-files.mjs";
import { makeTriggersFileCheck } from "../src/console/cli.mjs";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";

// Issue #1711: Check an event, the WorkEventCheckCalm card. What these hold beside the goldens (`helpers/event-check-goldens.mjs`): the
// form's words against the check's own lists, the page's panels in the card's order for each role, the answer's parts, what a
// role reads of a whole-file check, and the script that fills the panels and sends a file.

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
const PANELS = ["p-wecc-form", "p-wecc-others", "p-wecc-then", "p-wecc-never", "p-wecc-rest"];
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

async function pageFor(role, { readOnly = false, never = { notes: [], untold: [] }, projects = null } = {}) {
  const data = await loadPageData("trigger-check", {}, { now: () => NOW, fleet: { snapshot: async () => ({ readAt: NOW, ...(projects === null ? {} : { projects: { projects } }) }), parkedCount: async () => 0 }, applies: { never: (snapshot, asked) => (never === "throws" ? (() => { throw new Error("unread"); })() : { ...never, asked }) } }, { role, readOnly });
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

test("the page draws the card's panels in its order, each control off until the script arms it, and what never runs in the reader's role", async () => {
  for (const role of ["operator", "viewer"]) {
    const { data, page } = await pageFor(role);
    const at = PANELS.map((id) => page.indexOf(`id="${id}" data-panel`));
    assert.ok(at.every((i) => i > 0), `${role}: every panel`);
    assert.deepEqual([...at].sort((a, b) => a - b), at, `${role}: in the card's order`);
    assert.equal(data.never.asked, role, "the never list is read for the page's role");
    assert.ok(page.includes("<h1>Check an event</h1>") && page.includes('<span aria-current="page">Check an event</span>'), "its own title, and the view in the crumbs");
    // The second view of Automations, after the list it checks.
    assert.match(page, /<a href="\/automation">All<\/a><a href="\/automation\/map">Map<\/a><a href="\/automation\/check" aria-current="page">Check an event<\/a>/);
    assert.match(page, /<section id="p-wecc-never" data-panel><\/section>/, "nothing to say where every rule can run");
    assert.match(page, /data-event-check-part="others" hidden>/, "no empty card before an answer");
  }
  // Every control is drawn disabled, so without the script nothing can be sent into the address bar.
  const { page } = await pageFor("operator");
  const form = page.slice(page.indexOf("<form class=\"wf-stack\" data-trigger-check"), page.indexOf("</form>", page.indexOf("data-trigger-check")));
  const controls = [...form.matchAll(/<(select|input|textarea|button)\b[^>]*>/g)].map(([tag]) => tag);
  assert.ok(controls.length >= 14 && controls.every((tag) => / disabled[ >]/.test(tag)), controls.filter((tag) => !/ disabled[ >]/.test(tag)).join("\n"));
  // A reader that throws, or none, is said as not read, never as nothing.
  assert.ok((await pageFor("viewer", { never: "throws" })).page.includes(EVENT_CHECK_WORDS.neverUnread));
  // A never with no list of notes is never read as one: not read, and on an agent's page whose it is.
  assert.ok((await pageFor("viewer", { never: { untold: [] } })).page.includes(EVENT_CHECK_WORDS.neverUnread));
});

test("an agent's session opens the page: its copy of the data keeps no note's words, so what never runs says whose they are", async () => {
  const never = { notes: [{ reason: "earlier-rule", rows: [8], title: "An earlier rule always takes it", sentence: "Rule 8 never starts: rule 7 is earlier.", setIn: { label: "Rule 8", page: "trigger", query: { index: 7 } } }], untold: [] };
  const { data, page } = await pageFor("agent", { never });
  assert.ok(!Array.isArray(data.never?.notes), "an agent's copy holds no list of notes (agentReadProjection)");
  assert.ok(page.includes(EVENT_CHECK_WORDS.neverAgent.replace("'", "&#39;")) && !page.includes("Rule 8 never starts"));
});

test("the answer's two cards: what starts, every other automation and why not, a refusal that judges none, and the way on for each role", () => {
  const rules = [{ index: 0, row: 1, name: "Tidy", status: "not-applicable", reason: "different-source", sentence: "s", why: "a schedule starts it" }, { index: 1, row: 2, status: "matched", reason: "matched", sentence: "s", flow: "fix", why: "it would start" }, { index: 2, row: 3, flow: "fix", status: "shadowed", reason: "earlier-match", sentence: "s", why: "rule 2 takes it first" }];
  const parts = eventCheckParts({ matched: { index: 1, row: 2, route: "start", flow: "fix" }, rules }, { role: "viewer" });
  assert.deepEqual(Object.keys(parts), ["result", "others"]);
  assert.match(parts.result, /<p class="pg-say">rule 2, with the skill fix<\/p>/i);
  assert.match(parts.result, /href="\/automation\/triggers\/2"/);
  assert.match(parts.result, new RegExp(EVENT_CHECK_WORDS.meetUnread));
  assert.ok(!parts.others.includes("it would start"), "the winner is no other");
  // What listens to the same event stands before what a schedule starts, whatever the file's order.
  assert.deepEqual([...parts.others.matchAll(/<span>([^<]*)<small>([^<]*)</g)].map((m) => m.slice(1)), [["Rule 3, fix", "rule 2 takes it first"], ["Tidy", "a schedule starts it"]]);
  // A rule that runs a command says the command, never a skill.
  assert.match(eventCheckParts({ matched: { index: 1, row: 2, route: "start", command: "reconcile" }, rules }).result, /with the command reconcile/);
  // No winner: an operator is offered a new automation, a viewer is not.
  assert.ok(eventCheckParts({ matched: null, rules }, { role: "operator" }).result.includes(EVENT_CHECK_WORDS.newOne));
  assert.ok(!eventCheckParts({ matched: null, rules }, { role: "viewer" }).result.includes(EVENT_CHECK_WORDS.newOne));
  // A switched off one would take it: that one is the way on, and an operator may still make another.
  const off = (role) => eventCheckParts({ matched: null, off: { index: 1, row: 2, flow: "fix" }, rules }, { role }).result;
  assert.ok(off("operator").includes('href="/automation/triggers/2"') && off("operator").includes(EVENT_CHECK_WORDS.newOne));
  assert.ok(off("viewer").includes('href="/automation/triggers/2"') && !off("viewer").includes(EVENT_CHECK_WORDS.newOne));
  // A refusal: its sentence, nothing judged, so no other card and no rule to open.
  const refused = eventCheckParts({ refusal: { code: "input-invalid", sentence: "repository must be a forge repository path of at most 200 characters." } });
  assert.ok(refused.result.includes(EVENT_CHECK_WORDS.unchecked) && refused.result.includes("at most 200 characters"));
  assert.doesNotMatch(refused.result, /\/automation\/triggers\//);
  assert.equal(refused.others, "");
  assert.match(eventCheckParts({ refusal: { code: "triggers-unavailable", sentence: "x" } }).result, /The triggers file does not load.*href="#wec-file"/s);
});

test("the checks stand in order up to the first that says no, and nothing that is not known is drawn as fine", () => {
  const group = (key, name, word = "x") => ({ key, name, word });
  const groups = [group("when", "When"), group("slots", "Slots"), group("where", "Where"), group("money", "Money")];
  const row = (g, key, state, says) => ({ group: g, key, name: key, state, says, bounds: [], setIn: { label: "System", page: "system" } });
  const matched = { index: 1, row: 2, name: "Fix", route: "start", flow: "fix" };
  const draw = (rows, over = {}) => eventCheckParts({ matched, rules: [], meets: { first: null, off: false, later: [], recent: null, groups, rows, ...over } }).result;
  const stepsOf = (html) => [...html.slice(html.indexOf('<ol class="ck">'), html.indexOf("</ol>")).matchAll(/<li(?: class="ck--(no|to)")?>[\s\S]*?<b>([^<]*)<\/b>/g)].map((m) => [m[1] ?? "ok", m[2]]);
  const clear = [row("when", "pause", "clear", "none"), row("slots", "locks", "clear", "no lock"), row("where", "egress", "clear", "it can"), row("money", "dollars-everyone", "clear", "$1.00 of $5.00")];
  assert.deepEqual(stepsOf(draw(clear)), [["ok", "It may run now"], ["ok", "A slot is free"], ["ok", "It can start there"], ["ok", "The money is there"]]);
  // One says no: what comes after it is not claimed either way.
  const no = clear.map((r) => (r.key === "egress" ? { ...r, state: "refused", says: "build3's network proxy is down." } : r));
  assert.deepEqual(stepsOf(draw(no, { first: "egress" })), [["ok", "It may run now"], ["ok", "A slot is free"], ["no", "It can&#39;t reach the network"]]);
  // One that could not be read, or that depends, is neither.
  for (const state of ["unknown", "depends"]) {
    const steps = stepsOf(draw(clear.map((r) => (r.key === "locks" ? { ...r, state, says: "Valkey did not answer." } : r))));
    assert.deepEqual(steps[1], ["to", "Slots"], state);
  }
  // What only its run can tell stands last, as not settled.
  assert.deepEqual(stepsOf(draw(clear, { later: ["branch"] })).at(-1), ["to", "Asked only when its run starts"]);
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

test("a loader's words keep no host path: the deployment's own paths cut whole first, then every other absolute path, and nothing else touched", () => {
  assert.equal(withoutPaths("triggers file is not valid JSON: /srv/pi/triggers.json (Unexpected end)"), "triggers file is not valid JSON: .../triggers.json (Unexpected end)");
  assert.equal(withoutPaths('PI_TRIGGERS_FILE is "/srv/pi/t.json" here: make them agree.'), 'PI_TRIGGERS_FILE is ".../t.json" here: make them agree.');
  assert.equal(withoutPaths("cron trigger \"n\": run.folder does not exist: /srv/site/one."), "cron trigger \"n\": run.folder does not exist: .../one.");
  // A folder's name with a space is cut whole where the answer knows it; after a backtick, a bracket, a colon or `<`; a drive's either way; a share; a home.
  assert.equal(withoutPaths("no triggers file at /p/My Deploy 7BEzFT/triggers.json", ["/p/My Deploy 7BEzFT", "/p/My Deploy 7BEzFT/triggers.json"]), "no triggers file at .../triggers.json");
  assert.equal(withoutPaths("read /p/My Deploy 7BEzFT/.env", ["/p/My Deploy 7BEzFT"]), "read .../.env", "a file below a known folder is cut as one path");
  assert.equal(withoutPaths("at /p/My Deploy 7BEzFT/triggers.json: /p/My Deploy 7BEzFT.", ["/p/My Deploy 7BEzFT"]), "at .../triggers.json: .../My Deploy 7BEzFT.", "the folder itself by its own last name");
  for (const [text, cut] of [["`/srv/pi/triggers.json`", "`.../triggers.json`"], ["[/srv/pi/x]", "[.../x]"], ["at:/srv/x/y", "at:.../y"], ["</srv/pi/x>", "<.../x>"], ["C:/deploy/x.json", ".../x.json"], ["C:\\deploy\\x.json", ".../x.json"], ["\\\\server\\share\\x", ".../x"], ["~/deploy/.env", ".../.env"]]) assert.equal(withoutPaths(text), cut, text);
  for (const kept of ["see https://github.com/acme/web/settings", "a pattern 0 */2 * * *", "on 2026/12/20", "rule 1/2"]) assert.equal(withoutPaths(kept), kept);
});

test("a loader's reason in the page's words: a rule by the number a person reads, a setting by what it is, the console's own environment, and a cap in the card's words", () => {
  assert.deepEqual(Object.keys(SETTING_WORDS).sort(), [...new Set([...TRIGGERS_CHECK_ENV_KEYS, ...NEVER_ENV_KEYS, "WEBHOOK_SECRET"])].sort(), "every setting the check reads, worded");
  const said = inConsoleWords("trigger row 10 (index 9): run.maxCostUsd is above this deployment's PI_MAX_COST_USD. Lower it (.../triggers.json)", { file: ".../triggers.json" });
  assert.equal(said, "rule 10: run.maxCostUsd is above this deployment's cap per job. Lower it");
  assert.doesNotMatch(inConsoleWords("PI_WORKER_NAME is set in this shell and not in .../.env: unset it in this shell, or set GITHUB_INGEST=poll, or SOME_OTHER_KEY"), /[A-Z]+_[A-Z]+|this shell|index/);
  assert.equal(inConsoleWords("this file holds a GitHub rule, and with GITHUB_INGEST and GITHUB_AUTH_SOURCE unset that makes serve serve GitHub, which needs WEBHOOK_SECRET"), CONSOLE_REFUSALS.githubRule);
  assert.equal(inConsoleWords('watch source "prod" needs its signing secret WATCH_SIGNING, which is unset or blank here'), 'watch source "prod" needs its signing secret, which is unset or blank here');
  const answer = fileCheckAnswer({ path: "/d/triggers.json", result: { readers: ["worker"], refusals: [{ readers: ["worker"], reason: "trigger row 12 (index 11): run.maxCostUsd is above this deployment's PI_MAX_COST_USD (/d/triggers.json)", cap: { index: 11, usd: "9.00", deploymentUsd: "8.00" } }], counts: { triggers: 12, cron: 0, forge: 12, watch: 0 }, notes: [] }, never: null }, { role: "operator", known: ["/d", "/d/triggers.json"] });
  assert.equal(answer.refusals[0].words, "Rule 12's cap, $9.00, is above this deployment's $8.00.");
  assert.equal(answer.refusals[0].said, "trigger row 12 (index 11): run.maxCostUsd is above this deployment's PI_MAX_COST_USD (.../triggers.json)", "the command's words, for the operator's fold");
  const drawn = String(fileAnswerHtml(answer));
  assert.ok(drawn.includes("Rule 12&#39;s cap, $9.00, is above this deployment&#39;s $8.00. With this file it would not start again."));
  assert.match(drawn, new RegExp(`<b>${EVENT_CHECK_WORDS.saidFold}</b>`), "the command's words folded, an operator's");
  const shown = drawn.slice(0, drawn.indexOf("<details"));
  assert.doesNotMatch(shown, /index 11|PI_MAX_COST_USD/, "no zero-based index and no variable on the page outside the fold");
  assert.ok(!String(fileAnswerHtml(fileCheckAnswer({ path: "/d/triggers.json", result: answer.refusals.length ? { readers: ["worker"], refusals: [{ readers: ["worker"], reason: "x PI_MAX_COST_USD" }], counts: null, notes: [] } : null }, { role: "viewer" }))).includes("<details"), "a viewer gets no fold of the command's words");
});

test("what a role reads of a whole-file check: a person each reason in the page's words with its paths cut, an agent which services take it and the counts", () => {
  const judged = {
    path: "/srv/pi/triggers.json",
    result: { ok: false, readers: ["worker", "receiver", "poller"], refusals: [{ readers: ["worker"], reason: "cron trigger \"n\": run.folder does not exist: /srv/private-folder (/srv/pi/triggers.json)" }], counts: { triggers: 3, cron: 1, forge: 2, watch: 0 }, off: [{ index: 2, type: "label" }], notes: ["the worker here reads /srv/pi/x"], foldersUnjudged: false },
    never: { notes: [{ reason: "earlier-rule", index: 1, title: "An earlier rule always takes it", sentence: "Rule 2 never starts: rule 1 is earlier." }], untold: [] },
    problem: null,
  };
  const viewer = fileCheckAnswer(judged, { role: "viewer", known: ["/srv/pi", "/srv/pi/triggers.json"] });
  assert.equal(viewer.refusals[0].words, "Cron trigger \"n\": run.folder does not exist: .../private-folder");
  assert.equal(viewer.refusals[0].said, null, "the command's words are an operator's");
  assert.deepEqual(viewer.notes.map((n) => n.words), ["The worker here reads .../x"]);
  assert.equal(viewer.counts.off, 1);
  assert.equal(viewer.never.notes.length, 1);
  const agent = fileCheckAnswer(judged, { role: "agent" });
  assert.deepEqual(agent.refusals, [{ readers: ["worker"], words: null, said: null }]);
  assert.deepEqual(agent.notes, []);
  assert.equal(agent.never, null);
  assert.equal(agent.counts.triggers, 3);
  const drawn = String(fileAnswerHtml(agent));
  assert.match(drawn, /<b>The worker<\/b> refuses it\./);
  assert.ok(!drawn.includes("private-folder"));
  assert.match(fileCheckAnswer({ result: null, problem: "PI_MAX_COST_USD is \"8\" in this shell and \"9\" in /srv/pi/.env" }, { role: "operator", known: ["/srv/pi", "/srv/pi/.env"] }).problem.words, /in the console's own environment and "9" in \.\.\.\/\.env/);
  // Anyone else reads that the file was not judged, never which setting or where it is set.
  assert.deepEqual(fileCheckAnswer({ result: null, problem: "PI_MAX_COST_USD is set in this shell and not in /srv/pi/.env" }, { role: "viewer" }).problem, { words: EVENT_CHECK_WORDS.settingsOperator, said: null });
  assert.doesNotMatch(fileCheckAnswer({ result: null, problem: "x /srv/pi/.env" }, { role: "agent" }).problem.words, /srv|\.env/);
  // A viewer's answer was judged without the file's folders, and says whose they are.
  assert.ok(String(fileAnswerHtml(fileCheckAnswer({ ...judged, result: { ...judged.result, refusals: [], foldersUnjudged: true } }, { role: "viewer" }))).includes(EVENT_CHECK_WORDS.foldersOperator.replaceAll("'", "&#39;")));
});

test("the script arms the form, fills the two cards from one answer, and puts them back when the description changes", async () => {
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
  assert.equal(part("others").hidden, true, "nothing to say yet");
  call.answer(200, { html: "<p>old</p>", parts: { result: '<h2>Then</h2><div data-check-say tabindex="-1"><p>Fix billing issues</p></div>', others: "<h2>Why not</h2>" } });
  await flush();
  assert.match(part("result").textContent, /Fix billing issues/);
  assert.equal(part("others").hidden, false);
  assert.equal(w.document.activeElement, part("result").querySelector("[data-check-say]"), "what starts is read out");
  // Another description: the answer no longer holds, and each card is as the page drew it.
  w.type(field("repository"), "acme/web");
  form.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(part("others").hidden, true);
  assert.equal(part("others").textContent, "");
  assert.doesNotMatch(part("result").textContent, /Fix billing issues/);
  assert.deepEqual(w.history.states, []);
});

test("Where is picked from the repositories of the projects here, which fills what is sent; another one is typed", async () => {
  const projects = [{ id: "billing", members: ["github:acme/billing", "gitlab:acme/ui"] }, { id: "site", members: ["/srv/site", "github:acme/billing"] }];
  const { page } = await pageFor("operator", { projects });
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/check" });
  const form = w.document.querySelector("form[data-trigger-check]");
  const where = form.querySelector("[data-check-where]");
  // A folder is no repository, and one two projects share stands once.
  assert.deepEqual([...where.options].map((o) => o.textContent.trim()), ["acme/billing, on GitHub", "acme/ui, on GitLab", EVENT_CHECK_WORDS.elsewhere]);
  const typed = ["forge", "repository"].map((n) => form.querySelector(`[data-check-field="${n}"]`));
  assert.ok(typed.every((f) => f.hidden));
  const pick = (i) => { where.selectedIndex = i; where.dispatchEvent(new Event("change", { bubbles: true })); };
  const sent = () => { w.submit(form); return w.fetch.calls.at(-1).body; };
  assert.deepEqual([sent().forge, sent().repository], ["github", "acme/billing"]);
  pick(1);
  assert.equal(form.querySelector('[name="forge"]').value, "gitlab");
  assert.equal(form.querySelector('[name="repository"]').value, "acme/ui");
  pick(2);
  assert.ok(typed.every((f) => !f.hidden), "another one is typed");
  assert.equal(form.querySelector('[name="repository"]').value, "", "never the one picked before");
  // It is no field of the check: a check takes the fields it knows and refuses any other.
  assert.equal(where.getAttribute("name"), null);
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

test("an answer goes once the box is edited, and a file refused for its size can be chosen again", async () => {
  const { page } = await pageFor("viewer");
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/check" });
  const form = w.document.querySelector("form[data-triggers-file-check]");
  const box = form.querySelector('textarea[name="text"]');
  const answer = form.querySelector("[data-triggers-file-answer]");
  box.value = '{ "triggers": [] }';
  w.submit(form);
  w.fetch.calls[0].answer(200, { html: '<div class="wf-kept" role="status"><p class="wf-h4">All 3 services take it</p></div>' });
  await flush();
  assert.match(answer.textContent, /All 3 services take it/);
  box.value = '{ "triggers": [ {} ] }';
  box.dispatchEvent(new Event("input", { bubbles: true }));
  assert.ok(!answer.textContent.includes("All 3 services take it"), "the answer was of another file");
  assert.match(answer.textContent, /changed since its check/);
  // A refused choice clears the picker, so choosing the same file again is a change again.
  const pick = form.querySelector('input[type="file"]');
  pick.value = "C:\\fakepath\\triggers.json";
  pick.files = [{ size: FILE_CHECK_TEXT_BYTES + 1, text: async () => "" }];
  pick.dispatchEvent(new Event("change", { bubbles: true }));
  assert.match(answer.textContent, /so it was not read/);
  assert.equal(pick.value, "");
});

test("the Check a whole file link opens the fold it names: the fold carries the id the link points at", async () => {
  const { page } = await pageFor("operator");
  assert.ok(page.includes(`<details class="cl-o" id="${FILE_FOLD_ID}">`));
  const refused = eventCheckParts({ refusal: { code: "triggers-unavailable", sentence: "x" } });
  assert.ok(refused.result.includes(`href="#${FILE_FOLD_ID}"`));
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: `/automation/check#${FILE_FOLD_ID}` });
  assert.equal(w.document.getElementById(FILE_FOLD_ID).open, true, "the script opens the fold the address names (#1533)");
});

/** A deployment folder whose name holds a space, its .env and its triggers file, for the function serve wires. */
function deploymentOf(env = "") {
  const dir = join(tempDir("pd-1359-file-check-"), "My Deploy");
  nodeFs.mkdirSync(dir);
  nodeFs.writeFileSync(join(dir, "triggers.json"), JSON.stringify({ triggers: [] }));
  nodeFs.writeFileSync(join(dir, ".env"), `PI_TRIGGERS_FILE="${join(dir, "triggers.json")}"\nPI_MAX_COST_USD=8.00\nGITHUB_INGEST=poll\n${env}`);
  return dir;
}
const check = (dir, env = {}) => makeTriggersFileCheck({ triggersCli, eventCheck, env: { HOME: dir, ...env }, dir, platform: "linux", fs: nodeFs, now: () => NOW });

test("the console's whole-file check (cli.mjs) judges the text it is handed, by the role it is handed, and names no host path", async () => {
  const dir = deploymentOf();
  const folderFile = JSON.stringify({ triggers: [{ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/no/such/dir", flow: "tidy", task: "t" } }] });
  // The operator: the folder is looked for on this machine, and its refusal said with the command's words folded.
  const operator = await check(dir)(folderFile, { role: "operator" });
  assert.equal(operator.refusals.length, 1);
  assert.match(operator.refusals[0].words, /run\.folder does not exist: \.\.\.\/dir/);
  assert.equal(operator.foldersUnjudged, false);
  assert.match(operator.refusals[0].said, /run\.folder does not exist/, "an operator's answer keeps the command's words");
  // A viewer: the same file's folders are no question this machine answers, and the answer says whose they are.
  const viewer = await check(dir)(folderFile, { role: "viewer" });
  assert.deepEqual(viewer.refusals, []);
  assert.equal(viewer.foldersUnjudged, true);
  // No role handed is no operator.
  assert.equal((await check(dir)(folderFile, {})).foldersUnjudged, true);
  // An agent: which services, never why.
  const agent = await check(dir)(JSON.stringify({ triggers: [{ on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "fix", maxCostUsd: 9 } }] }), { role: "agent" });
  assert.deepEqual(agent.refusals, [{ readers: ["worker"], words: null, said: null }]);
  // The text handed is the one judged, never the file on disk (which loads).
  const broken = await check(dir)("{ \"triggers\": [", { role: "operator" });
  assert.deepEqual(broken.refusals.map((r) => r.readers), [["worker", "receiver", "poller"]]);
  // The deployment's folder, its name with a space, is in no word of any answer.
  for (const answer of [operator, viewer, broken]) assert.ok(!JSON.stringify(answer).includes("My Deploy"), JSON.stringify(answer));
  // A cap above this deployment's, in the card's words with its two amounts.
  const capped = await check(dir)(JSON.stringify({ triggers: [{ on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "fix" } }, { on: { type: "label", any: ["y"] }, run: { kind: "github", flow: "fix", maxCostUsd: 9 } }] }), { role: "viewer" });
  assert.equal(capped.refusals[0].words, "Rule 2's cap, $9.00, is above this deployment's $8.00.");
});

test("the console's whole-file check tells no one but an operator whether a variable is set: a pasted secret's name, WEBHOOK_SECRET, or a setting in its own environment", async () => {
  const dir = deploymentOf("POLL_REPOS=o/r\nSET_IN_ENV_FILE=yes\n");
  const watch = { on: { type: "watch", id: "w1", source: "prod", fingerprint: ["service"], window: "10m", cooldown: "1h", maxPerDay: 2 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop" } } };
  const naming = (name) => JSON.stringify({ watchSources: { prod: { verify: "hmac-sha256", secretEnv: name, maxPerDay: 10 } }, triggers: [watch] });
  const env = { SHELL_ONLY_1359: "x" };
  const asked = async (role) => Promise.all(["SET_IN_ENV_FILE", "NOT_SET_1359", "SHELL_ONLY_1359"].map((name) => check(dir, env)(naming(name), { role })));
  // An operator's three answers differ: set, unset, and set where the services do not read it.
  const [set, unset, shellOnly] = await asked("operator");
  assert.deepEqual(set.refusals, []);
  assert.match(unset.refusals[0].words, /needs its signing secret, which is unset or blank here/);
  assert.match(shellOnly.problem.words, /set in the console's own environment and not in/);
  // A viewer's and an agent's are one answer whatever the name, and say whose the question is.
  for (const role of ["viewer", "agent"]) {
    const answers = await asked(role);
    for (const answer of answers) assert.deepEqual(answer, answers[0], role);
    assert.deepEqual(answers[0].refusals, []);
    assert.equal(answers[0].secretsUnjudged, true);
    assert.ok(String(fileAnswerHtml(answers[0])).includes(EVENT_CHECK_WORDS.secretsOperator.replaceAll("'", "&#39;")));
  }
  // WEBHOOK_SECRET, where serve would serve GitHub on the file: an operator's refusal, nobody else's.
  const github = deploymentOf("");
  const label = JSON.stringify({ triggers: [{ on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "fix" } }] });
  const unpolled = join(github, ".env");
  nodeFs.writeFileSync(unpolled, nodeFs.readFileSync(unpolled, "utf8").replace("GITHUB_INGEST=poll\n", ""));
  assert.equal((await check(github)(label, { role: "operator" })).refusals[0].words, CONSOLE_REFUSALS.githubRule);
  for (const role of ["viewer", "agent"]) assert.deepEqual((await check(github)(label, { role })).refusals, [], role);
  // A setting this console's environment sets and the .env does not: an operator reads which, anyone else that it could not be told.
  const worker = { PI_WORKER_NAME: "build3" };
  assert.match((await check(dir, worker)(label, { role: "operator" })).problem.words, /^This machine's worker name is set in the console's own environment/);
  for (const role of ["viewer", "agent"]) assert.deepEqual((await check(dir, worker)(label, { role })).problem, { words: EVENT_CHECK_WORDS.settingsOperator, said: null }, role);
  // One only what never takes effect reads: the line that says it was not judged names it for an operator alone.
  const daily = { PI_DAILY_COST_USD: "5" };
  assert.match((await check(dir, daily)(label, { role: "operator" })).never.untold.join("\n"), /not judged: the daily dollar cap is set in the console's own environment/);
  const viewerNever = (await check(dir, daily)(label, { role: "viewer" })).never.untold;
  assert.equal(viewerNever.length, 1);
  assert.doesNotMatch(viewerNever[0], /PI_|setting of this deployment|console's own environment|\.env/);
});

test("an answer that refuses the description judges no other automation, even where it names some, and every other one past the first is behind its count", () => {
  const rules = Array.from({ length: 7 }, (_, i) => ({ index: i, row: i + 1, flow: "fix", status: "not-matched", reason: "label", sentence: "s", why: `its label is l${i}` }));
  assert.equal(eventCheckParts({ refusal: { code: "input-invalid", sentence: "No." }, rules }).others, "");
  const { others } = eventCheckParts({ matched: null, rules });
  assert.match(others, /<summary class="cl-more">3 more</);
  assert.ok(others.indexOf("its label is l3") < others.indexOf("cl-more") && others.indexOf("cl-more") < others.indexOf("its label is l4"));
});

// Review of #1711: the browser cannot point at a field in a closed part, so Check did nothing and said nothing.
test("a number the browser refuses opens the part it stands in", async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, nodeFs.readFileSync(new URL("./fixtures/console/trigger-check.operator.html", import.meta.url), "utf8"));
  const field = w.document.querySelector("#wec-n");
  const fold = field.closest("details");
  assert.ok(fold && !fold.hasAttribute("open"));
  const event = new Event("invalid", { bubbles: false });
  field.dispatchEvent(event);
  assert.ok(fold.open === true || fold.hasAttribute("open"));
});
