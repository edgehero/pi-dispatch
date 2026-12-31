// Looks like one you have on New task (issue #1698, `DES-SAME-TASK`, `REQ-SAME-TASK`): who may ask, over a real console's own port; what the page's script asks
// and when, and what it leaves alone; and what became of words that were added to an issue. What is found is stood in: it has tests of its own.
import { makeConsoleAudit } from "@edgehero/pi-dispatch/console-audit";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
import * as sessions from "../src/console/sessions.mjs";
import { NEW_TASK_DRAW, drawNewTask } from "./helpers/new-task-goldens.mjs";
import { Event, fakeStorage, fakeTimers, runConsoleScript } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const PATH = "/api/same-tasks";
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const TOKENS = { operator: `pdc_${"o".repeat(43)}`, viewer: `pdc_${"v".repeat(43)}`, agent: `pdc_${"a".repeat(43)}` };
const NOW = Date.UTC(2026, 11, 31, 12);
const both = { files: [], words: ["export", "button"], score: 3 };
const ROW = { ref: "github:acme/web#528", item: "github:acme/web#528", title: "Show progress while an export runs", state: "open", lane: "work", both, known: true };

async function served(t, { readOnly = false, sameTasks = async () => ({ rows: [ROW], unread: [], azure: false }) } = {}) {
  const now = () => NOW;
  const file = { version: 1, generation: 0, tokens: Object.entries(TOKENS).map(([role, token]) => ({ name: `${role}-1`, role, sha256: sha256(token), createdAt: "2026-10-01T00:00:00.000Z" })) };
  const asked = [], rows = [];
  const audit = makeConsoleAudit({ logsDir: tempDir("same-audit-"), now });
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly, maxMs: 12 * 3600_000 }, now, audit: { append: (row) => { audit.append(row); rows.push(row); return row; } },
    sessions: sessions.makeSessionStore({ now }), cookies: sessions, tickets: { issue: () => ({ ticket: "t" }), redeem: () => ({ refusal: "no" }) },
    readTokens: () => ({ file }), findToken: (f, presented) => f.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }), writePauseWindows: () => ({ ok: true }),
    pageDeps: { env: {}, now, deployment: { folder: "pi-dispatch" }, sameTasks: async (q, more) => { asked.push(q); return sameTasks(q, more); } }, actionDeps: {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const cookies = {};
  for (const [role, token] of Object.entries(TOKENS)) cookies[role] = (await fetch(`${origin}/login`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ token }) })).headers.get("set-cookie").split(";")[0];
  rows.length = 0;
  const post = (role, body = { project: "web", title: "Export button", body: "It is dead", forge: true }, { headers = {}, signal } = {}) => fetch(`${origin}${PATH}`, { method: "POST", signal, headers: { origin, "content-type": "application/json", ...(role === null ? {} : { cookie: cookies[role] }), ...headers }, body: JSON.stringify(body) });
  return { asked, rows, post };
}

test("an operator alone asks what looks the same, on a console that takes changes, and nothing of it is logged (issue #1698)", async (t) => {
  const c = await served(t);
  for (const [role, status] of [["viewer", 403], ["agent", 403], [null, 401]]) assert.equal((await c.post(role)).status, status, String(role));
  assert.equal((await c.post("operator", undefined, { headers: { origin: "https://elsewhere.example" } })).status, 403);
  for (const bad of [{ title: "x" }, { project: "web", words: ["export"] }]) assert.equal((await c.post("operator", bad)).status, 400);
  assert.deepEqual(c.asked, [], "none of those reached the search");
  const res = await c.post("operator");
  const body = await res.json();
  assert.deepEqual([res.status, body.refs, body.open], [200, ["github:acme/web#528"], ["github:acme/web#528"]]);
  assert.match(body.html, /id="p-wntc-same"[^]*Show progress while an export runs[^]*and pi works on it/);
  assert.deepEqual(c.asked, [{ project: "web", repository: undefined, title: "Export button", body: "It is dead", not: [], forge: true, short: false }]);
  assert.match((await (await c.post("operator", { ...c.asked[0], repository: undefined, short: true })).json()).html, /<section[^>]*id="p-wntc-same"[^>]*><details class="wf-fold"><summary>/, "one line that opens, where a page asks for it");
  c.asked.length = 1;
  assert.deepEqual(c.rows, [], "a look is no write");
  const readOnly = await served(t, { readOnly: true });
  assert.deepEqual([(await readOnly.post("operator")).status, readOnly.asked], [403, []]);
  const away = await served(t, { sameTasks: async () => { throw new Error("redis://secret@host is away"); } });
  const failed = await away.post("operator");
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /secret/);
});

test("a page that went on ends the wait for the forge (issue #1698)", async (t) => {
  let ended;
  const over = new Promise((resolve) => (ended = resolve));
  const c = await served(t, { sameTasks: (_q, { signal }) => new Promise((resolve) => signal.addEventListener("abort", () => { ended(true); resolve(null); })) });
  const stop = new AbortController();
  const asked = c.post("operator", undefined, { signal: stop.signal }).catch((error) => error.name);
  while (c.asked.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  stop.abort();
  assert.equal(await asked, "AbortError");
  assert.equal(await over, true);
});

// ---- the page's script -------------------------------------------------------------------------------------------------------

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const part = (...refs) => ({ html: `<section id="p-wntc-same"><ul>${refs.map((ref) => `<li>${ref}<button type="submit" form="wn-add" name="ref" value="${ref}">Add this to it</button></li>`).join("")}</ul><button type="button" data-nt-not>Not the same</button></section>`, refs, open: refs });
const NONE = { html: "", refs: [], open: [] };
/** New task's page in a tab; `answer(body, n)` is what the console says to each look. */
function open(markup, { answer = () => NONE, storage = fakeStorage(), url = "/tasks/new?project=web", preview = { ticket: "t", title: "Previewing", html: "" } } = {}) {
  const looks = [], previews = [], timers = fakeTimers();
  const fetchFn = async (path, init) => {
    const body = JSON.parse(init?.body ?? "null");
    const is = (status, json) => ({ status, ok: status === 200, json: async () => json, headers: { get: () => null } });
    if (path !== PATH) { previews.push([path, body]); return is(200, preview); }
    looks.push({ ...body, signal: init.signal, person: init.headers["x-console-person"] });
    const got = await answer(body, looks.length);
    return got === null ? is(503, { error: "away" }) : is(200, got);
  };
  const world = runConsoleScript(CONSOLE_SCRIPT, markup, { url, sessionStorage: storage, timers, fetch: fetchFn });
  const field = (name) => world.document.querySelector(`form[data-new-task] [name="${name}"]`);
  const hold = () => world.document.querySelector("[data-nt-same]");
  return {
    world, looks, previews, storage, field, hold,
    async type(name, value) { world.type(field(name), value); field(name).dispatchEvent(new Event("input", { bubbles: true })); await settle(); },
    async after(ms) { timers.tick(ms); await settle(); await settle(); },
    async press(el) { el.dispatchEvent(new Event("click", { bubbles: true })); await settle(); },
  };
}
const asks = (p) => p.looks.map((l) => [l.forge, l.title, l.body]);

test("after each pause in the typing it looks here first and then with the forge, one look at a time, and with nothing written it asks nothing (issue #1698)", async () => {
  const markup = await drawNewTask({ query: { project: "web" } });
  assert.match(markup, /data-nt-same hidden><\/div>/, "nothing is said of it before");
  const p = open(markup, { answer: (body) => (body.forge ? part("github:acme/web#528", "github:acme/web#9") : part("github:acme/web#528")) });
  await p.after(5_000);
  assert.deepEqual(p.looks, []);
  await p.type("body", "The export");
  await p.after(400);
  await p.type("body", "The export button is dead");
  await p.after(499);
  assert.deepEqual(p.looks, [], "it waits for a pause of half a second");
  await p.after(1);
  assert.deepEqual(asks(p), [[false, "", "The export button is dead"], [true, "", "The export button is dead"]]);
  assert.deepEqual([p.looks[0].project, p.looks[0].repository, p.looks[0].not], ["web", "github:acme/web", []]);
  assert.deepEqual([p.hold().hidden, p.hold().querySelectorAll("li").length], [false, 2]);
  // The same words again ask nothing, as a tick of the box or a move of the focus would.
  await p.type("body", "The export button is dead");
  await p.after(1_000);
  assert.equal(p.looks.length, 2);
  // Words taken away take the part away.
  await p.type("body", "");
  await p.after(500);
  assert.deepEqual([p.looks.length, p.hold().hidden, p.hold().innerHTML], [2, true, ""]);
});

test("what stands stays until the forge has answered too, a late answer to other words is dropped, and one that fails leaves what is known here (issue #1698)", async () => {
  const waits = [];
  const p = open(await drawNewTask({ query: { project: "web" } }), { answer: (body, n) => (n === 2 || n === 4 || n === 6 ? new Promise((resolve) => waits.push(resolve)) : part(`github:acme/web#${n}`)) });
  const shown = () => p.hold().querySelectorAll("li button").map((b) => b.getAttribute("value"));
  await p.type("body", "The export button");
  await p.after(500);
  assert.deepEqual(shown(), ["github:acme/web#1"], "what is known here is there at once");
  await p.type("body", "The export button is dead");
  await p.after(500);
  assert.equal(p.looks[1].signal.aborted, true, "the first look is over");
  waits[0](part("github:acme/web#99"));
  await settle();
  assert.deepEqual(shown(), ["github:acme/web#1"], "neither the late answer nor half of the new one");
  waits[1](part("github:acme/web#3", "github:acme/web#40"));
  await settle();
  assert.deepEqual(shown(), ["github:acme/web#3", "github:acme/web#40"]);
  await p.type("body", "The export button is dead in Safari");
  await p.after(500);
  waits[2](null);
  await settle();
  assert.deepEqual(shown(), ["github:acme/web#5"], "with no answer of the second what the first found stands");
  // And where nothing stood: what was found for words that were changed since is not drawn for a moment first.
  const slow = [], q = open(await drawNewTask({ query: { project: "web" } }), { answer: () => new Promise((resolve) => slow.push(resolve)) });
  await q.type("body", "The export button");
  await q.after(500);
  await q.type("body", "Dark mode");
  await q.after(500);
  slow[0](part("github:acme/web#1"));
  await settle();
  assert.equal(q.hold().hidden, true);
});

test("it takes no focus, and the field a person is in stays where it is on the screen (issue #1698)", async () => {
  const p = open(await drawNewTask({ query: { project: "web" } }), { answer: (body) => (body.forge ? part("github:acme/web#1", "github:acme/web#2") : part("github:acme/web#1")) });
  const { document } = p.world;
  // The part is above the title: each row of it moves the title 60 px down.
  p.field("title").getBoundingClientRect = () => ({ top: 400 + 60 * p.hold().querySelectorAll("li").length });
  await p.type("title", "The export button is dead");
  await p.after(500);
  assert.equal(document.activeElement, p.field("title"));
  assert.deepEqual(document.scrolls.filter((s) => s.by !== undefined).map((s) => s.by), [60, 60]);
});

test("a button of the part that has the focus keeps it when the forge has answered; where it went, the title gets it and no other button (issue #1698)", async () => {
  const waits = [];
  const p = open(await drawNewTask({ query: { project: "web" } }), { answer: (body) => (body.forge ? new Promise((resolve) => waits.push(resolve)) : part("github:acme/web#1", "github:acme/web#2")) });
  const { document } = p.world;
  const add = (ref) => p.hold().querySelectorAll('button[form="wn-add"]').find((b) => b.getAttribute("value") === ref) ?? null;
  const look = async (words) => { await p.type("body", words); await p.after(500); };
  await look("The export button is dead");
  add("github:acme/web#2").focus();
  waits[0](part("github:acme/web#3", "github:acme/web#2"));
  await settle();
  assert.deepEqual([document.activeElement === add("github:acme/web#2"), document.activeElement.getAttribute("value")], [true, "github:acme/web#2"]);
  await look("The export button is dead in Safari");
  p.hold().querySelector("[data-nt-not]").focus();
  waits[1](part("github:acme/web#3"));
  await settle();
  assert.equal(document.activeElement.hasAttribute("data-nt-not"), true);
  await look("The export button is dead in Safari 17");
  add("github:acme/web#3").focus();
  waits[2](part("github:acme/web#4"));
  await settle();
  assert.equal(document.activeElement === p.field("title"), true, "its own went, and Enter must not do what another button does");
  await look("The export button is dead in Safari 18");
  add("github:acme/web#4").focus();
  waits[3](NONE);
  await settle();
  assert.deepEqual([p.hold().hidden, document.activeElement === p.field("title")], [true, true]);
});

test("Not the same takes away those shown, for this task and in this tab, and what is kept goes with the task (issue #1698)", async () => {
  const markup = await drawNewTask({ query: { project: "web" } });
  const storage = fakeStorage();
  const answer = (body) => { const left = ["github:acme/web#1", "github:acme/web#2"].filter((ref) => !body.not.includes(ref)); return left.length === 0 ? NONE : part(...left); };
  const p = open(markup, { storage, answer });
  await p.type("body", "The export button is dead");
  await p.after(500);
  await p.press(p.hold().querySelector("[data-nt-not]"));
  assert.deepEqual([p.hold().hidden, p.world.document.activeElement], [true, p.field("title")], "the button is gone, so the focus goes to what comes next");
  await p.after(0);
  assert.deepEqual([p.looks.at(-1).not, p.hold().hidden], [["github:acme/web#1", "github:acme/web#2"], true]);
  // Read again, and as its own words come back they are still not the same.
  const again = open(markup, { storage, answer });
  await again.after(0);
  assert.deepEqual([again.looks[0].not, again.looks[0].body], [["github:acme/web#1", "github:acme/web#2"], "The export button is dead"]);
});

test("Create task names the open ones it showed, and Add this to it sends the form's own words to the one it stands beside (issue #1698)", async () => {
  const p = open(await drawNewTask({ query: { project: "web" } }), { answer: () => ({ ...part("github:acme/web#528", "github:acme/web#498"), open: ["github:acme/web#528"] }) });
  const { document } = p.world;
  await p.type("body", "The export button is dead");
  await p.type("title", "Export button dead");
  await p.after(500);
  const task = document.querySelector("form[data-new-task]");
  p.world.submit(task, task.querySelector("[data-enter]"));
  await settle();
  const add = p.hold().querySelectorAll('button[form="wn-add"]')[0];
  p.world.submit(document.getElementById("wn-add"), add);
  await settle();
  assert.deepEqual(p.previews.map(([path, body]) => [path, body.same ?? null]), [["/api/act/task-create/preview", ["github:acme/web#528"]], ["/api/act/task-add/preview", null]]);
  assert.deepEqual(p.previews[1][1], { project: "web", ref: "github:acme/web#528", title: "Export button dead", body: "The export button is dead" });
  assert.equal(document.getElementById("wn-same").nextElementSibling?.id, "confirm-slot", "its preview opens under the part");
});

test("a task on a folder has the part too (issue #1698)", async () => {
  const markup = await drawNewTask({ query: { project: "both", folder: 1 }, projects: [{ id: "both", members: ["github:acme/site", "/srv/site-assets"] }] });
  assert.match(markup, /data-action="folder-task-create"[^]*data-nt-same data-nt-short hidden><\/div>/);
  const p = open(markup, { url: "/tasks/new?project=both&folder=1", answer: () => part("local:both#4") });
  await p.type("body", "The images of the home page are too large");
  await p.after(500);
  assert.deepEqual([p.looks[0].repository, p.looks[0].project, p.hold().hidden], [undefined, "both", false]);
  // A browser that does not say which button was pressed: this form's own one is meant, never Add this to it, which stands before it.
  p.world.submit(p.world.document.querySelector("form[data-new-task]"));
  assert.match(p.world.document.getElementById("confirm-slot").textContent, /Previewing: Create task/);
});

test("where the page says more already the part is one line, and one a person opened stays open while it is drawn again (issue #1698)", async () => {
  const short = async (name) => (await NEW_TASK_DRAW[`${name}.operator`]()).includes("data-nt-same data-nt-short hidden>");
  assert.deepEqual([await short("task-draft-done"), await short("task-new")], [false, false], "whole beside a person's own words and beside a draft with nothing to tell");
  for (const name of ["task-draft-stale", "task-new-folder", "task-draft-folder-done", "task-draft-running", "task-draft-failed-bound", "task-draft-lost", "task-draft-gone", "task-draft-marked"]) assert.equal(await short(name), true, name);
  const line = (...refs) => ({ ...part(...refs), html: part(...refs).html.replace("<ul>", "<details><summary>Looks like one you have</summary><ul>").replace("</section>", "</details></section>") });
  const p = open(await NEW_TASK_DRAW["task-draft-running.operator"](), { url: "/tasks/new?draft=0123456789abcdef", answer: (body, n) => (n < 3 ? line("github:acme/web#1") : line("github:acme/web#2")) });
  await p.type("body", "The export button is dead");
  await p.after(500);
  assert.deepEqual([p.looks.at(-1).short, p.hold().querySelector("details").hasAttribute("open")], [true, false]);
  await p.type("title", "Export button dead");
  p.hold().querySelector("details").open = true;
  p.hold().querySelector("summary").focus();
  await p.after(500);
  assert.deepEqual([p.hold().textContent.includes("web#2"), p.hold().querySelector("details").open, p.world.document.activeElement.tagName], [true, true, "SUMMARY"]);
});

test("beside the preview of Add this to it only the task it is about stays, also once the part is drawn again (issue #1698)", async () => {
  const both = ["github:acme/web#528", "github:acme/web#498"];
  const p = open(await drawNewTask({ query: { project: "web" } }), { preview: { ticket: "t", title: "Previewing", html: '<button type="button" data-cancel>Cancel</button>' }, answer: (body, n) => part(...(n < 3 ? both : /none/.test(body.title) ? [both[0]] : [...both, "github:acme/web#7"])) });
  const { document } = p.world, asked = () => p.hold().querySelectorAll("li.tk--asked").map((li) => li.querySelector("button").value);
  const adds = () => p.hold().querySelectorAll('button[form="wn-add"]'), cancel = () => document.querySelector("#confirm-slot [data-cancel]");
  await p.type("body", "The export button is dead");
  await p.after(500);
  assert.deepEqual(asked(), []);
  p.world.submit(document.getElementById("wn-add"), adds()[1]);
  await settle();
  assert.deepEqual(asked(), [both[1]]);
  await p.type("title", "Export button dead");
  await p.after(500);
  assert.deepEqual([p.hold().querySelectorAll("li").length, asked()], [3, [both[1]]]);
  // An answer without it and then one with it: it is marked again.
  await p.type("title", "none");
  await p.after(500);
  assert.deepEqual([adds().length, asked()], [1, []]);
  await p.type("title", "Export button dead");
  await p.after(500);
  assert.deepEqual([adds().length, asked()], [3, [both[1]]]);
  cancel().focus();
  await p.press(cancel());
  assert.deepEqual(asked(), [], "all of them again once it is closed");
  assert.equal(document.activeElement === adds()[1], true, "and the keyboard is at the button it was opened with, as it is drawn now");
  // One that is gone by then has no button: the title has the focus, and stays a stop for the Tab key.
  p.world.submit(document.getElementById("wn-add"), adds()[1]);
  await settle();
  await p.type("title", "none");
  await p.after(500);
  cancel().focus();
  await p.press(cancel());
  assert.deepEqual([document.activeElement === p.field("title"), p.field("title").hasAttribute("tabindex")], [true, false]);
});

// ---- what became of added words ------------------------------------------------------------------------------------------------

test("what became of words that were added is said of the comment and of the run, each way it can end (issue #1698)", async () => {
  const ASK = { v: 1, id: "0123456789abcdef", at: "2026-10-24T11:59:00.000Z", by: "ops", mode: "add", project: "web", member: "github:acme/web", same: "0".repeat(64), ref: "github:acme/web#528", automation: { index: 1, name: "On a comment", digest: "0".repeat(64), flow: "fix" } };
  const page = async (over) => (await drawNewTask({ query: "ask=0123456789abcdef", asked: { ...ASK, ...over } })).replace(/^[^]*<main/, "<main");
  const said = async (over) => (await page(over)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").replaceAll("&#39;", "'");
  for (const [over, words] of [
    [{ state: "pending" }, "takes it within 5 minutes, or nothing is added."],
    [{ state: "taken", host: "mini1" }, "mini1 is writing it on web#528."],
    [{ state: "started" }, "It is on web#528, and its run is in line"],
    [{ state: "started", theirs: true }, "A run of it was in line already"],
    [{ state: "opened", automation: undefined }, "Nothing started from it."],
    [{ state: "unstarted", why: "busy" }, "It is on web#528, and no run started Something works on it already. What you wrote stays on it."],
    [{ state: "unstarted", why: "asked" }, "this is none: answer it on its task."],
    [{ state: "refused", why: "not-open" }, "web#528 is not open any more. Nothing was added and nothing started. Your words are kept in this tab."],
    [{ state: "refused", why: "moved" }, "GitHub has web#528 under another repository's name now: give the project that name, or add your words there. Nothing was added"],
    [{ state: "refused", why: "forge-refused", status: 403, host: "mini1" }, "GitHub did not take the comment (HTTP 403)"],
    [{ state: "unknown", why: "no-answer" }, "Look at web#528 before you add it again"],
    [{ state: "unknown", why: "not-finished", madeAt: "2026-10-24T11:59:30.000Z" }, "It is on web#528, and whether a run started is not known"],
    [{ state: "expired", why: "no-host" }, "Nothing was added. Your words are kept in this tab."],
  ]) {
    const text = await said(over);
    assert.ok(text.includes(words), `${JSON.stringify(over)}: ${words}\n${text.slice(0, 1_500)}`);
    assert.equal(/data-new-task-end="made"/.test(await page(over)), ["started", "opened", "unstarted"].includes(over.state) || over.madeAt !== undefined, "the tab's words go once they are on the issue, and stay else");
    assert.doesNotMatch(text, /undefined|null|\[object/);
  }
  // A work item of Azure DevOps is its project's there, and the board has it by the repository it was made for.
  assert.match(await page({ state: "started", member: "azure:Shop/web", ref: "azure:Shop#12" }), /href="[^"]*open=azure%3Ashop%2Fweb%2312#task-open"/);
});
