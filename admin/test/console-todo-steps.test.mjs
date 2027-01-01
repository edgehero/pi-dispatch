import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { questionTodoOf } from "@edgehero/pi-dispatch/question-record";
import { forgeFileLinkOf } from "../src/read-model.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { STEP_WORDS, mailHrefOf, todoAllDone, todoStepsInner } from "../src/console/todo-steps.mjs";
import { html } from "../src/console/html.mjs";
import { todoFacts, todoUntilText } from "../src/console/todo-part.mjs";
import { Event, parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";
import { TASKS_NOW } from "./helpers/task-goldens.mjs";
import { DOCS93, TODO_ID, drawTodo, todoRecord } from "./helpers/todo-acts-goldens.mjs";

/**
 * Issue #1743: a step a person does where it stands. What is drawn of each kind, what is never offered, and what the browser does with
 * it: Copy gives the lines that are seen, a value goes quoted into the commands after it and nowhere else.
 */
const SHA = "b".repeat(40);
const TERM = { kind: "computer", name: "Terminal" };
const COMMAND = "for name in EMAIL PASSWORD; do\n  op read -n \"op://Shop/live-test/$name\" |\n    gh secret set \"SHOP_TEST_$name\" --repo acme/web\ndone\n\ngh secret list --repo acme/web";
const STEPS = [
  { do: "Copy the 2 values from 1Password to GitHub", where: TERM, command: COMMAND, changes: "2 secrets of acme/web", then: "you see `SHOP_TEST_EMAIL`", source: { path: "docs/live-test.md", from: 12, to: 17, commit: SHA } },
  { do: "Find the name of the role", where: TERM, command: "aws iam list-roles --output text", value: { name: "role", label: "The name you see" }, source: "pi" },
  { do: "Delete that one right", where: TERM, command: "aws iam delete-role-policy --role-name {role} --policy-name old", deletes: "this deletes one right on the test stack. It can't be taken back", over: "It is not there" },
  { do: "Send this mail", where: { kind: "message", name: "your own mail" }, message: { to: "service@parcels.example", subject: "On which days?", text: "Hello,\n\nOn which days & where?", files: [{ file: "countries.csv", size: 2100 }, { file: "lost.csv", held: "not-kept" }] } },
  { do: "See that both names stand there", where: { kind: "page", name: "github.com" }, open: { url: "https://github.com/acme/web/settings/secrets/actions", label: "Open the secrets of acme/web" } },
  { do: "Swap the batteries", where: { kind: "place", name: "the UPS, beside mini1" }, parts: ["Open the front panel.", "Pull the tray out."], open: { url: "https://batteries.example/manual#page=14", label: "The manual, page 14" } },
];
const record = (steps = STEPS, over = {}) => todoRecord({ version: 6, todo: { ...todoRecord().todo, steps }, ...over });
const inner = (rec, opts = {}) => String(todoStepsInner({ id: TODO_ID, generation: 1 }, questionTodoOf(rec), { now: TASKS_NOW, act: true, ...opts }));
const drawn = (rec, opts) => parseDocument(`<!doctype html><html><head></head><body><main id="main">${inner(rec, opts)}</main></body></html>`);
const textOf = (el) => el.textContent.replace(/\s+/g, " ").trim();
const rows = (doc) => doc.querySelectorAll("ol.do > li");
const linesOf = (box) => [...box.querySelector("pre").children].map((el) => el.textContent);

test("each kind of step says where and holds the thing itself, in the order what, where, what it deletes, the thing, where it comes from, what you see", () => {
  const [run, find, remove, mail, page, hand] = rows(drawn(record()));
  assert.deepEqual(linesOf(run), COMMAND.split("\n"), "every line, the empty one too");
  assert.match(textOf(run), /On your computer, in Terminal.*The same as docs\/live-test\.md, lines 12 to 17.*It changes 2 secrets of acme\/web\. You see SHOP_TEST_EMAIL\.$/);
  assert.equal(run.querySelector("p.do-f a").getAttribute("href"), `https://github.com/acme/docs/blob/${SHA}/docs/live-test.md?plain=1#L12-L17`);
  assert.equal(run.querySelector("p.do-n code").textContent, "SHOP_TEST_EMAIL");
  assert.ok(textOf(find).includes(STEP_WORDS.piWrote));
  assert.match(textOf(remove), /This deletes one right on the test stack\. It can't be taken back\..*\{role\}.*Copy waits for what you fill in at step 2\..*It is not there$/);
  assert.match(textOf(mail), /From your own mail.*To ?service@parcels\.example.*countries\.csv, 2 KB.*lost\.csv: it was not kept/);
  assert.equal(mail.querySelector("a[download]").getAttribute("href"), "/api/artifact?id=gh-5b3e&name=countries.csv");
  assert.equal(page.querySelector("a.btn").getAttribute("href"), "https://github.com/acme/web/settings/secrets/actions");
  assert.equal(page.querySelector(".ny__host"), null, "the forge of the request needs no naming");
  assert.deepEqual([textOf(hand.querySelector(".do-w")), hand.querySelectorAll("ol.rq-ol li").length, hand.querySelector(".ny__host").textContent], ["At the UPS, beside mini1", 2, "batteries.example"]);
});

test("the words The same as a file stand only where the worker found the lines: nothing is said where it could not look", () => {
  const said = (source) => textOf(rows(drawn(record([{ do: "Run it", where: TERM, command: "make x", ...(source === undefined ? {} : { source }) }])))[0]);
  assert.match(said({ path: "a b.md", from: 3, to: 3, commit: SHA }), /The same as a b\.md, line 3$/, "a path no link is built from is still named");
  assert.ok(said("pi").endsWith(STEP_WORDS.piWrote));
  for (const none of [undefined, {}, { path: "a.md" }]) assert.ok(!/The same as|pi wrote/.test(said(none)));
});

test("what held a secret is shown as taken out, and is not copied, opened or sent", () => {
  const doc = drawn(record([
    { do: "Call it", where: TERM, command: "curl -H 'Authorization: Bearer [redacted]' https://api.acme.dev", lost: "command", source: "pi" },
    { do: "Open it", where: { kind: "page", name: "acme.dev" }, open: { url: "https://acme.dev/?token=[redacted]", label: "Open it" }, lost: "open" },
    { do: "Send it", where: { kind: "message", name: "your own mail" }, message: { to: "a@b.example", text: "The key is [redacted]" }, lost: "message" },
  ]));
  const [run, open, send] = rows(doc);
  assert.ok(textOf(run).includes(STEP_WORDS.secret) && textOf(run).includes(STEP_WORDS.lostCommand) && !textOf(run).includes(STEP_WORDS.piWrote));
  assert.ok(textOf(open).includes(STEP_WORDS.lostOpen));
  assert.ok(textOf(send).includes(STEP_WORDS.lostMessage));
  assert.equal(doc.querySelectorAll("button[data-do-copy]").length + doc.querySelectorAll("li a").length, 0);
});

test("no address but a plain https one becomes a button, whatever a record holds", () => {
  for (const url of ["javascript:alert(1)", "http://acme.dev/", "https://a:b@acme.dev/", "data:text/html,x", "nothing"]) {
    assert.equal(drawn(record([{ do: "Open it", where: { kind: "page", name: "x" }, open: { url, label: "Open" } }])).querySelectorAll("a").length, 0, url);
  }
  const markup = inner(record([{ do: "<img src=x>", where: { kind: "place", name: "<b>x</b>" }, parts: ["`<i>`"], then: "\"><script>" }]));
  assert.ok(!/<img|<i>|<script>|<b>x/.test(markup));
});

test("a mail opens whole in the person's own program, its lines ended as a mail's are, and only for an address of mail", () => {
  const href = mailHrefOf({ to: "a@b.example, c@d.example", subject: "Hi & you?", text: "One\n\nTwo=2" });
  assert.equal(href, "mailto:a@b.example,c@d.example?subject=Hi%20%26%20you%3F&body=One%0D%0A%0D%0ATwo%3D2");
  for (const to of ["the web shop", "a@b", "a@b.example?bcc=x@y.example", "a@b.example\nbcc:x@y.example", ""]) assert.equal(mailHrefOf({ to, text: "x" }), null, to);
});

test("an older step that only names a file has a button that opens it on the default branch of its own repository", () => {
  const doc = drawn(record(["Run the command from docs/live-test.md", "Read https://wiki.example/x first", "Follow the steps in this issue", "Buy 2 batteries"]));
  const [file, address, item, none] = rows(doc).map((row) => row.querySelector("a")?.getAttribute("href") ?? null);
  assert.deepEqual([file, address, item, none], ["https://github.com/acme/docs/blob/HEAD/docs/live-test.md", "https://wiki.example/x", null, null]);
  assert.match(textOf(rows(doc)[0]), /Open docs\/live-test\.md$/);
  const env = { PI_GITLAB_URL: "https://gitlab.acme.example", GITLAB_URL: "https://gitlab.acme.example" };
  assert.equal(forgeFileLinkOf({ kind: "gitlab", repo: "acme/web", commit: null, path: "docs/a.md" }, env), "https://gitlab.acme.example/acme/web/-/blob/HEAD/docs/a.md");
  assert.equal(forgeFileLinkOf({ kind: "github", repo: "acme/web", commit: null, path: "../a.md" }), null);
});

test("a step that is ticked keeps its line with who and when and folds the rest; one that was over ends the steps after it", () => {
  const ticked = rows(drawn(record(STEPS, { ticks: [{ step: 1, at: TASKS_NOW, by: "ops" }] })))[0];
  assert.ok(ticked.querySelector("input[type=checkbox]").hasAttribute("checked") && !ticked.querySelector("details").hasAttribute("open"));
  assert.match(textOf(ticked.querySelector(".do-w")), /ticked by ops, now$/);
  const over = drawn(record(STEPS.slice(0, 4), { ticks: [{ step: 3, at: TASKS_NOW, by: "ops", skip: 3 }, { step: 4, at: TASKS_NOW, by: "ops", skip: 3 }] }));
  assert.match(textOf(rows(over)[2].querySelector(".do-w")), /It is not there.*ops, now$/);
  assert.equal(rows(over)[3].querySelector("input[type=checkbox]"), null, "nobody has to do it, and the one before takes it back");
  assert.match(textOf(rows(over)[3].querySelector(".do-w")), /Not needed, since step 3 was over already/);
  assert.equal(todoAllDone({ steps: [{ done: true }, { done: false }] }), false);
});

test("a time to be asked again stands under steps that need a computer, and nowhere else", () => {
  const of = (rec, opts = {}) => String(html`${todoFacts({ id: TODO_ID, generation: 1, options: "todo", state: "open", todo: {} }, questionTodoOf(rec), { now: TASKS_NOW, act: true, full: true, href: () => "/tasks/x", ...opts }).find(([name]) => name === "Steps")[1]}`);
  assert.match(of(record()), /data-do-evening/);
  for (const [why, markup] of [["no computer", of(record([STEPS[4]]))], ["read only", of(record(), { act: false })], ["done already", of(record([STEPS[0]], { ticks: [{ step: 1, at: 1, by: "ops" }] }))]]) assert.ok(!markup.includes("data-do-evening"), why);
  assert.deepEqual([todoUntilText(Date.parse("2026-12-20T00:00:00Z")), todoUntilText(Date.parse("2026-12-20T18:00:00Z"))], ["Sun 20 Dec", "Sun 20 Dec, 18:00 UTC"]);
});

// ---- the script ------------------------------------------------------------------------------------------------------------------

const page = async (rec, opts = {}) => {
  const copied = [];
  const world = runConsoleScript(CONSOLE_SCRIPT, await drawTodo(rec), { url: `/tasks/${encodeURIComponent(DOCS93)}`, secure: true, ...(opts.phone ? { matchMedia: () => ({ matches: true }) } : {}), navigator: { clipboard: { writeText: async (text) => { if (opts.refuse) throw new Error("no"); copied.push(text); } } } });
  const step = (n) => rows(world.document)[n - 1];
  const copy = async (n) => { const btn = step(n).querySelector("button[data-do-copy]"); btn.dispatchEvent(new Event("click", { bubbles: true })); await new Promise((r) => setImmediate(r)); return btn; };
  const fill = (n, value) => { const field = step(n).querySelector("[data-do-value]"); world.type(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); };
  return { ...world, copied, step, copy, fill };
};

test("a ticked step keeps its box to fill in while a later command waits for it, and only what was done is said to be done", () => {
  const waits = (ticks) => rows(drawn(record(STEPS, { ticks }))).map((row) => row.querySelector("details[data-do-fold]")?.hasAttribute("open") ?? null);
  const n = STEPS.findIndex((step) => step.value !== undefined) + 1, user = STEPS.findIndex((step) => (step.command ?? "").includes(`{${STEPS[n - 1].value.name}}`)) + 1;
  assert.ok(n > 0 && user > n);
  const tick = (step, over = {}) => ({ step, at: TASKS_NOW, by: "ops", ...over });
  assert.equal(waits([tick(n)])[n - 1], true, "its page was read again, so it is asked once more");
  assert.equal(waits([tick(n), tick(user)])[n - 1], false);
  assert.match(textOf(drawn(record(STEPS, { ticks: STEPS.slice(n - 1).map((_, i) => tick(n + i, { skip: n })) }))), new RegExp(`1 of ${STEPS.length} done, ${STEPS.length - n} not needed`));
});

test("Copy gives exactly the lines that are seen, with no line break after the last, and says so for two seconds", async () => {
  const w = await page(record());
  const btn = await w.copy(1);
  assert.deepEqual(w.copied, [COMMAND]);
  assert.deepEqual(w.copied[0].split("\n"), linesOf(w.step(1)));
  // A screen reader hears whose Copy it is, which stays as the word before it changes.
  assert.deepEqual([...btn.querySelectorAll("span")].map(textOf), ["Copied", "the command of step 1"]);
  w.tick(2000);
  assert.equal(textOf(btn.querySelector("span")), "Copy");
  await w.copy(4);
  assert.equal(w.copied[1], STEPS[3].message.text, "a message keeps its own lines");
});

test("a value stands quoted in each later command, its Copy waits until then, and it is sent nowhere", async () => {
  const w = await page(record());
  const btn = () => w.step(3).querySelector("button[data-do-copy]");
  assert.equal(btn().disabled, true);
  const before = w.fetch.calls?.length ?? 0;
  for (const value of ["shop-test-api-4f21", "it's", "two words", "a;rm -rf x", "$(id)", "=ls", "~root", "`id`", "a\"b", "x\\y"]) {
    w.fill(2, value);
    assert.equal(btn().disabled, false, value);
    await w.copy(3);
    const word = /--role-name (.*) --policy-name old$/.exec(w.copied.at(-1))[1];
    // What a shell reads of it is the one word that was filled in.
    assert.deepEqual(execFileSync("/bin/sh", ["-c", `for a in ${word}; do printf '%s|' "$a"; done`], { encoding: "utf8" }), `${value}|`, value);
    assert.equal(linesOf(w.step(3))[0], w.copied.at(-1), "and it is what stands there");
  }
  w.fill(2, "plain-name_1.2");
  assert.match(linesOf(w.step(3))[0], /--role-name plain-name_1\.2 --policy/, "a plain one stands as it is");
  for (const none of ["", "  ", "a\u200bb", "a\u202eb", "a\u00a0b"]) {
    w.fill(2, none);
    assert.equal(btn().disabled, true, JSON.stringify(none));
    assert.match(linesOf(w.step(3))[0], /\{role\}/);
  }
  assert.equal(w.fetch.calls?.length ?? 0, before);
  assert.equal(w.document.querySelectorAll("[data-do-value]").filter((el) => el.getAttribute("name") !== null).length, 0, "no form can send it");
});

test("on a phone a command is folded, and a ticked step whose box a later command waits for is not", async () => {
  const w = await page(record(STEPS, { ticks: [{ step: 2, at: TASKS_NOW, by: "ops" }] }), { phone: true });
  const open = (n) => w.step(n).querySelector("details[data-do-fold]").open === true;
  assert.deepEqual([open(1), open(2), open(3)], [false, true, false]);
  const after = await page(record(STEPS, { ticks: [2, 3].map((step) => ({ step, at: TASKS_NOW, by: "ops" })) }), { phone: true });
  assert.equal(after.step(2).querySelector("details[data-do-fold]").open === true, false, "no command waits for it any more");
});

test("a value goes with the box that asked for it: steps written anew that ask for something else by the same name start empty", async () => {
  const w = await page(record(STEPS.slice(1, 3)));
  w.fill(1, "old-role");
  const box = w.step(1).querySelector("input[type=checkbox]");
  box.checked = true;
  box.dispatchEvent(new Event("change", { bubbles: true }));
  await w.fetch.open("/api/act/todo-tick/preview").answer(200, { ok: true, ticket: "t", atOnce: true, paid: false });
  const anew = [{ ...STEPS[1], value: { ...STEPS[1].value, label: "Another name" } }, STEPS[2]], ticks = [{ step: 1, at: TASKS_NOW, by: "ops" }];
  await w.fetch.open("/api/act/todo-tick/confirm").answer(200, { ok: true, stepsHtml: { row: inner(record(anew, { ticks })), full: inner(record(anew, { ticks }), { full: true }) } });
  assert.match(linesOf(w.step(2))[0], /--role-name \{role\} --policy/);
  assert.equal(w.step(1).querySelector("[data-do-value]").value, "");
});

test("what was filled in and what was opened stay through a tick, and the last tick makes Done the button to press, which nothing sends", async () => {
  const w = await page(record(STEPS.slice(1, 3)));
  w.fill(1, "it's");
  const box = w.step(1).querySelector("input[type=checkbox]");
  box.checked = true;
  box.dispatchEvent(new Event("change", { bubbles: true }));
  await w.fetch.open("/api/act/todo-tick/preview").answer(200, { ok: true, ticket: "t", atOnce: true, paid: false });
  const steps = (ticks) => ({ row: inner(record(STEPS.slice(1, 3), { ticks })), full: inner(record(STEPS.slice(1, 3), { ticks }), { full: true }) });
  await w.fetch.open("/api/act/todo-tick/confirm").answer(200, { ok: true, stepsHtml: steps([{ step: 1, at: TASKS_NOW, by: "ops" }]) });
  assert.match(linesOf(w.step(2))[0], /--role-name 'it'\\''s' --policy/);
  const end = w.document.querySelector("#todo-939393939393");
  const says = () => [textOf(end.querySelector("[data-end-says]")), end.classList.contains("do-e--now"), end.querySelector("button[type=submit]").classList.contains("btn--answer")];
  assert.deepEqual(says(), ["When both are done", false, false], "one is left");
  w.step(2).querySelector("form[data-do-over] button").dispatchEvent(new Event("click", { bubbles: true }));
  const asked = w.fetch.open("/api/act/todo-tick/preview");
  assert.deepEqual([asked.body.steps, asked.body.done, asked.body.over], [2, true, true]);
  await asked.answer(200, { ok: true, ticket: "u", atOnce: true, paid: false });
  await w.fetch.open("/api/act/todo-tick/confirm").answer(200, { ok: true, stepsHtml: steps([{ step: 1, at: TASKS_NOW, by: "ops" }, { step: 2, at: TASKS_NOW, by: "ops", skip: 2 }]) });
  assert.deepEqual(says(), ["Nothing is left to do, and pi doesn't know it yet", true, true]);
  assert.ok(!w.fetch.calls.some((call) => call.url.startsWith("/api/act/todo-report")), "a person tells pi, and no tick does");
});

test("where the browser does not let a page copy, no press says Copied", async () => {
  const w = await page(record(), { refuse: true });
  assert.notEqual(textOf(await w.copy(1)), "Copied");
});

test("a page drawn with every step ticked says that pi doesn't know it yet, with the filled button, and one with a step left has neither", async () => {
  const of = async (ticks) => { const end = parseDocument(await drawTodo(record(STEPS.slice(0, 2), { ticks }))).querySelector("#todo-939393939393"); return [textOf(end.querySelector("[data-end-says]")), end.classList.contains("do-e--now"), end.querySelector("button[type=submit]").classList.contains("btn--answer")]; };
  assert.deepEqual(await of([{ step: 1, at: 1, by: "ops" }, { step: 2, at: 1, by: "ops" }]), ["Both are ticked, and pi doesn't know it yet", true, true]);
  assert.deepEqual(await of([{ step: 1, at: 1, by: "ops" }]), ["When both are done", false, false]);
});

test("a step that only names another place has a button to it, and one button for all of them that asks pi for the steps, or where that stands", () => {
  const POINTS = ["Run the command from docs/live-test.md", "Do what this issue says", "Say when it is done"];
  const older = record(POINTS, { version: 3 });
  const draw = (asking, opts = {}) => parseDocument(`<!doctype html><html><head></head><body><main id="main">${String(todoStepsInner({ id: TODO_ID, generation: 4 }, { ...questionTodoOf(older), ...(asking === undefined ? {} : { asking }) }, { now: TASKS_NOW, act: true, ...opts }))}</main></body></html>`);
  const ask = (doc) => doc.querySelectorAll('form[data-action="steps-draft"]');
  const none = { capMicros: 200_000, draft: null };
  const doc = draw(none);
  assert.equal(ask(doc).length, 1, "one press is for all of them");
  assert.equal(rows(doc)[0].querySelectorAll('form[data-action="steps-draft"]').length, 1);
  assert.match(textOf(rows(doc)[0]), /Open docs\/live-test\.md.*Ask pi for the steps$/);
  assert.deepEqual([...ask(doc)[0].querySelectorAll("input")].map((el) => [el.getAttribute("name"), el.getAttribute("value")]), [["questionId", TODO_ID], ["generation", "4"]]);
  for (const [why, got] of [["nobody who may ask", draw(none, { act: false })], ["a load that read none", draw(undefined)], ["turned off here", draw({ capMicros: 0, draft: null })], ["unread", draw({ unread: true })]]) assert.equal(ask(got).length, 0, why);
  assert.match(textOf(rows(draw({ unread: true }))[0]), /could not be read/);
  const d = { id: "a".repeat(16), provider: "anthropic", model: "claude-x", capMicros: 200_000, host: "mini1" };
  const row = (draft) => { const at = draw({ capMicros: 200_000, draft: { ...d, ...draft } }); return [textOf(rows(at)[0]), ask(at)[0]?.querySelector('input[name="again"]')?.getAttribute("value") ?? null, at.querySelectorAll('form[data-action="steps-draft-stop"]').length]; };
  assert.deepEqual(row({ state: "drafted" }).slice(1), [null, 0], "its new steps are on their way to this page");
  for (const [state, re] of [["pending", /within 10 minutes, or nothing is spent/], ["running", /takes about a minute/]]) { const [text, again, stop] = row({ state }); assert.match(text, re); assert.deepEqual([again, stop], [null, 1]); }
  for (const [draft, re] of [
    [{ state: "failed", why: "no-draft", costMicros: 12_000 }, /does not say how to do this\. It cost \$0\.012\./], [{ state: "failed", why: "repository", costMicros: 0 }, /mini1 could read neither the file nor the issue\. Look at Connections\. Nothing was spent\./],
    [{ state: "expired" }, /No machine took it in time\. Nothing was spent\./], [{ state: "lost" }, /ended before it was done\. Its whole cap, \$0\.20, counts as spent\./], [{ state: "stopped", costMicros: 0 }, /It was stopped\./],
    [{ state: "failed", why: "cap", costMicros: 0 }, /had no room for it with anthropic\/claude-x/], [{ state: "failed", why: "image", costMicros: 0 }, /too old for this/], [{ state: "failed", why: "changed", costMicros: 0 }, /changed after you asked/],
    [{ state: "failed", why: "bound" }, /billed more/], [{ state: "failed", why: "budget", costMicros: 0 }, /A limit/], [{ state: "failed", why: "model", costMicros: 0 }, /may not be used on mini1/],
  ]) { const [text, again, stop] = row(draft); assert.match(text, re); assert.deepEqual([again, stop], [d.id, 0], "who saw it end may ask again"); }
  // One whose command held a secret can be asked for too, and one that says what to do cannot.
  const lost = questionTodoOf(record([{ do: "Copy the values", where: TERM, command: "x [redacted]", lost: "command" }]));
  assert.match(String(todoStepsInner({ id: TODO_ID, generation: 1 }, { ...lost, asking: none }, { now: TASKS_NOW, act: true })), /data-action="steps-draft"/);
});
