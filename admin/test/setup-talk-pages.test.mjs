import assert from "node:assert/strict";
import { test } from "node:test";
import { TALK_PICKS } from "../src/setup-talk.mjs";
import { barLike } from "./helpers/preview-bar.mjs";
import { pageQueryString, parsePageQuery } from "../src/console/pages.mjs";
import { SETUP_TALK_WORDS, TALK_WAY } from "../src/console/panels/setup-talk.mjs";
import { LOOK_WORDS } from "../src/console/setup-talk-words.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { parseDocument, runConsoleScript, trapGlobalFetch } from "./helpers/script-dom.mjs";
import { SETUP_TALK_DRAW, TALK_AT, drawLong, drawTalk, machineOf, ran, talkSo } from "./helpers/setup-talk-goldens.mjs";

/** Setting pi-dispatch up from the browser (issue #1762, `REQ-BROWSER-FIRST-RUN-SETUP`): what each page asks, of whom, and what it may stand on. */

const main = (html) => /<main id="main"[^]*?<\/main>/.exec(html)[0].replace(/<div id="live-note"[^]*?(?=<section|<div class="wf-stack"|<div class="calm")/, "");
/** The panels that say something: `[[id, html]]`. */
const spoken = (html) => [...html.matchAll(/<(?:section|div) id="(p-w[a-z0-9-]+)" data-panel>([^]*?)<\/(?:section|div)>(?=\n|<section|<div id=|<\/|$)/g)].map((m) => [m[1], m[2]]).filter(([, inner]) => inner.trim() !== "");
const part = (html, id) => { const doc = parseDocument(html), el = doc.getElementById(id); assert.ok(el, id); return el; };
const textOf = (html) => html.replace(/<(?:summary|details)[^]*?<\/details>/g, " ").replace(/<span class="sr">[^]*?<\/span>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const QUESTIONS = ["setup-ask-empty", "setup-ask", "talk-name", "talk-jobs", "talk-where", "talk-hub", "talk-folder", "talk-more", "talk-repositories", "talk-look", "talk-task", "talk-moves"];
const ID = { "setup-ask-empty": "p-wsuc-login", "setup-ask": "p-wsuc-login", "talk-name": "p-wfrc-name", "talk-jobs": "p-wfrc-jobs", "talk-where": "p-wfrc-where", "talk-hub": "p-wfrc-hub", "talk-folder": "p-wfrc-folder", "talk-more": "p-wfrc-more", "talk-repositories": "p-wfrc-repos", "talk-look": "p-wfrc-look", "talk-task": "p-wfrc-task", "talk-moves": "p-wfrc-moves" };

test("each question is the page's one heading in one panel of at most 80 words, with one filled button at most and no word of pi-dispatch's own", async () => {
  for (const name of QUESTIONS) {
    const html = await SETUP_TALK_DRAW[`${name}.operator`](), panel = part(html, ID[name]).innerHTML;
    assert.equal((html.match(/<h1/g) ?? []).length, 1, `${name}: one heading`);
    assert.match(panel, /<h1>/, `${name}: the question is it`);
    const words = textOf(panel).split(" ");
    assert.ok(words.length <= 80, `${name}: ${words.length} words`);
    assert.ok((main(html).match(/btn--primary/g) ?? []).length <= 1, `${name}: one filled button`);
    assert.doesNotMatch(textOf(main(html)), /\b(?:starters?|triggers?|flows?|workers?|prox(?:y|ies)|roles?|residents?)\b/i, `${name}: words a person who begins knows`);
    for (const none of ['class="wf-side', 'type="search"', "wf-crumbs"]) assert.ok(!html.includes(none), `${name}: no ${none}`);
  }
});

test("a purple mark stands only where a run waits for a person, and the dots say how far the talk is", async () => {
  for (const name of QUESTIONS) {
    const html = await SETUP_TALK_DRAW[`${name}.operator`]();
    assert.equal(/class="mk mk--ask"/.test(main(html)), name === "talk-moves", name);
    const step = { "talk-name": 1, "talk-jobs": 2, "talk-look": 4, "talk-task": 5, "talk-moves": 5 }[name] ?? (name.startsWith("talk-") ? 3 : null);
    if (step !== null) assert.match(html, new RegExp(`aria-label="Question ${step} of 5"`), name);
  }
  assert.deepEqual([...new Set(Object.values(TALK_WAY))], [1, 2, 3, 4, 5]);
});

test("the first three questions stand on this machine's files alone: no queue, no worker, no job image, no model and no look at anything", async () => {
  const nothing = machineOf({ queue: { state: "working" }, proxy: { state: "waiting" }, worker: { state: "waiting" }, image: { state: "waiting" } });
  for (const [step, asks] of [[null, SETUP_TALK_WORDS.name], ["jobs", "What may I take off your hands?"], ["where", SETUP_TALK_WORDS.where]]) {
    const html = await drawTalk("setup-talk", { snapshot: null, machine: nothing, talk: step === null ? null : talkSo(step), logins: null, issues: null, plan: null });
    assert.ok(html.includes(asks.replace("'", "&#39;")), `${step}: asked`);
    assert.match(html, /data-action="setup-talk-say"/, `${step}: and it can be answered`);
    assert.match(html, /mini1 is getting ready, 0 of 4/, `${step}: one small line says the rest`);
  }
});

test("Set up: Go on comes with the first sign-in or a key, another plan of the same provider is asked for as one, and a sign-in needs no queue", async () => {
  assert.ok(!(await SETUP_TALK_DRAW["setup-ask-empty.operator"]()).includes("Go on"));
  const one = await SETUP_TALK_DRAW["setup-ask.operator"]();
  assert.match(one, /Claude Max, signed in/); assert.match(one, /href="\/setup\/talk"[^>]*>[^]*?Go on/); assert.match(one, /href="\/setup\?login=anthropic&amp;another=1"/); assert.match(one, /href="\/setup\?login=openai"/);
  assert.match(await drawTalk("setup", { held: [{ kind: "key", provider: "openrouter" }] }), /1 API key set\. [^]*?/);
  assert.match(await drawTalk("setup", { held: [{ kind: "key", provider: "openrouter" }] }), /Go on/);
  const step = await drawTalk("setup", { query: "login=anthropic&another=1", snapshot: null });
  assert.match(step, /data-setup-login="anthropic" data-host="mini1" data-another/); assert.match(step, /<h1>Add another Claude plan<\/h1>/);
  assert.match(await SETUP_TALK_DRAW["setup-ask-google.operator"](), /data-setup-login-terms/, "Google's terms are accepted before it opens");
  assert.match(await drawTalk("setup", { logins: { refusal: "logins-unread" } }), /could not be read/, "a list nobody read is no empty one");
});

test("what does not start on this machine is one sentence with Try again, and nothing else is; a machine that is ready says nothing", async () => {
  const stuck = await SETUP_TALK_DRAW["setup-ask-stuck.operator"]();
  assert.match(stuck, /Docker does not answer on mini1/); assert.equal((stuck.match(/data-action="setup-ready-again"/g) ?? []).length, 1); assert.match(stuck, /What it saw/);
  assert.ok(!stuck.includes("getting ready"));
  for (const html of [await SETUP_TALK_DRAW["setup-ask-empty.operator"](), await SETUP_TALK_DRAW["talk-name.operator"]()]) assert.ok(!/getting ready|setup-ready-again/.test(html));
  assert.match(await drawTalk("setup-talk", { machine: machineOf({}, { listen: "failed-port" }), talk: talkSo("jobs", { place: { forge: "github" } }) }), /mini1 does not hear from GitHub yet/);
});

test("the one look is at most five lines, carries the digest of what it shows, and says what it leaves out and what it waits for", async () => {
  for (const name of ["talk-look", "talk-look-long"]) {
    const html = await SETUP_TALK_DRAW[`${name}.operator`](), panel = part(html, "p-wfrc-look");
    const lines = panel.querySelector("ul.cl").querySelectorAll("li").length;
    assert.ok(lines >= 4 && lines <= 5, `${name}: ${lines} lines`);
    const form = panel.querySelector('form[data-action="setup-talk-apply"]');
    assert.equal(form.querySelector('input[name="digest"]').getAttribute("value"), "d".repeat(64));
  }
  const long = await SETUP_TALK_DRAW["talk-look-long.operator"]();
  assert.match(long.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "), /Posts and newsletters is left out it works in a folder/);
  for (const said of ["write our board minutes", "The work waits for mini1."]) assert.ok(long.includes(said), said);
  assert.match(await SETUP_TALK_DRAW["talk-look-no-model.operator"](), /href="\/setup"[^>]*>[^]*?Add one/, "and what is missing leads to where it is given");
  assert.ok(!(await SETUP_TALK_DRAW["talk-look-no-model.operator"]()).includes("setup-talk-apply"));
});

test("nobody but an operator on a console that takes changes is asked anything, and what a person said is theirs", async () => {
  const talk = talkSo("where", { own: "write our board minutes" });
  for (const role of ["viewer", "agent"]) for (const page of ["setup", "setup-talk", "overview"]) {
    const html = await drawTalk(page, { role, talk });
    assert.match(html, /pi-dispatch is being set up/, `${role} on ${page}`);
    for (const none of ["data-action=\"setup-talk", "Sam", "board minutes", "data-setup-login"]) assert.ok(!html.includes(none), `${role} on ${page}: no ${none}`);
  }
  const ro = await drawTalk("setup-talk", { readOnly: true, talk });
  assert.match(ro, /This console is read-only/); assert.ok(!ro.includes("data-action="));
  assert.match(await drawTalk("setup-talk", { setupTalk: null }), /This console sets nothing up by itself/);
});

test("set up another way, and set up by the talk: the list stands at the address, and the talk asks for a first task", async () => {
  for (const more of [{ fresh: false }, { setupTalk: null }, { change: ran() }]) {
    const html = await drawTalk("setup", more);
    assert.match(html, /<h2>Do it by hand<\/h2>/); assert.equal(part(html, "p-wsuc-login").innerHTML, "");
  }
  const made = await drawTalk("setup", { undoable: true, fresh: false, talk: talkSo("task") });
  assert.match(made, /data-action="setup-talk-undo"/);
  assert.match(await drawTalk("setup-talk", { fresh: false }), /It is set up already/);
});

test("the first task: an issue's Start carries what starts it, and what is still read, empty or not listed is said", async () => {
  const html = await SETUP_TALK_DRAW["talk-task.operator"](), forms = part(html, "p-wfrc-task").querySelectorAll('form[data-action="task-start"]');
  assert.equal(forms.length, 3);
  const fields = Object.fromEntries([...forms[0].querySelectorAll("input")].map((i) => [i.getAttribute("name"), i.getAttribute("value")]));
  assert.deepEqual(fields, { item: "github:acme/web#41", with: `0.${"e".repeat(64)}` });
  assert.match(await SETUP_TALK_DRAW["talk-task-reading.operator"](), /Reading the newest issues of web/);
  assert.match(await SETUP_TALK_DRAW["talk-task-none.operator"](), /None of them has an open issue/);
  const talk = talkSo("task", { place: { forge: "azure", connected: true, found: ["acme/board/web"], repos: ["acme/board/web"] } }), at = { undoable: true, fresh: false, talk, settle: true };
  const open = await drawTalk("setup-talk", { undoable: true, fresh: false, settle: true, talk: talkSo("task", { place: { forge: "forgejo", connected: true, found: ["acme/web"], repos: ["acme/web"] } }), issues: { issues: [{ number: 1, title: "A typo" }], guarded: false } });
  assert.match(open, /Protect the main branch of web first/);
  assert.ok(!open.includes('data-action="task-start"'), "a Start that would be refused is not offered");
  assert.match(await drawTalk("setup-talk", { ...at, issues: { issues: [], unlisted: true } }), /are not listed here/);
  assert.match(await drawTalk("setup-talk", { ...at, issues: { refusal: "unreachable" } }), /Azure DevOps did not answer/);
  assert.match(textOf(part(html, "p-wfrc-task").innerHTML), /The newest open issues of web\. Start adds pi:fix\./);
  const github = { undoable: true, fresh: false, settle: true, talk: talkSo("task", { place: { forge: "github", connected: true, found: ["acme/web"], repos: ["acme/web"] } }) };
  for (const machine of [machineOf({ worker: { state: "working" } }), machineOf({ image: { state: "working" } }), { ...machineOf(), failed: { part: "worker", reason: "worker" } }]) {
    const away = await drawTalk("setup-talk", { ...github, machine });
    assert.match(away, /Start comes once mini1 is ready/);
    assert.ok(away.includes("Export button does nothing") && !away.includes('data-action="task-start"'), "an ask no machine takes ends after five minutes, and a job with no image is refused");
  }
  const none = await drawTalk("setup-talk", { ...at, starts: null });
  assert.ok(!none.includes('data-action="task-start"'), "nothing starts by a label there"); assert.match(none, /data-nt-said/);
});

test("after Start the page says what became of it: in line, or that nothing started and why", async () => {
  const at = { undoable: true, fresh: false, talk: talkSo("task", { place: { forge: "github", connected: true, found: ["acme/web"], repos: ["acme/web"] } }), query: "started=github%3Aacme%2Fweb%2341" };
  const said = async (ask) => textOf(part(await drawTalk("setup-talk", { ...at, start: { ask: ask === null ? null : { by: "ops", at: new Date(TALK_AT).toISOString(), ...ask } } }), "p-wfrc-moves").innerHTML);
  for (const ask of [null, { state: "pending" }, { state: "taken" }, { state: "made" }, { state: "started" }]) assert.match(await said(ask), /^What happens now In line/, ask?.state);
  assert.match(await said({ state: "refused", why: "not-open" }), /^It did not start Nothing started: it is not an open issue any more\. Pick another Open its page$/);
  assert.match(await said({ state: "refused", why: "label-held" }), /a label on it keeps this automation away/);
  assert.match(await said({ state: "expired", why: "no-host" }), /^It did not start No machine that holds this project took it/);
  assert.match(await said({ state: "unknown" }), /^Whether it started is not known/);
  assert.match(textOf(part(await drawTalk("setup-talk", { ...at, start: { unreadable: "ETIMEDOUT" } }), "p-wfrc-moves").innerHTML), /^Whether it started is not known The queue did not answer/);
  assert.match(await SETUP_TALK_DRAW["talk-not-started.operator"](), /href="\/setup\/talk"[^>]*>[^]*?Pick another/);
});

test("work in a folder alone ends with what now runs by itself, and offers no task that would be refused", async () => {
  const html = await SETUP_TALK_DRAW["talk-by-itself.operator"](), text = textOf(part(html, "p-wfrc-task").innerHTML);
  assert.match(text, /^Done\. This now runs by itself A digest of your sources each morning at 05:00, in notes .* A page each Monday at 07:00, in notes /);
  assert.ok(!html.includes("data-nt-said") && !html.includes('data-action="task-start"'));
  assert.match(textOf(part(await SETUP_TALK_DRAW["home-by-itself.operator"](), "p-wfrc-half").innerHTML), /^pi works by itself now A digest of your sources each morning at 05:00, in notes\. .* See it$/);
});

test("Home has one line while nothing ran, and says once what the first task made", async () => {
  const line = async (more) => textOf(part(await drawTalk("overview", more), "p-wfrc-half").innerHTML);
  assert.match(await line({}), /^Set pi-dispatch up .* Begin$/);
  assert.match(await line({ talk: talkSo("where") }), /^Go on with setting up pi knows your name and what it may do\. It still asks where the work lives\. Go on$/);
  assert.match(await line({ undoable: true, fresh: false, talk: talkSo("task") }), /^Give pi a first task/);
  assert.match(await line({ fresh: false }), /^Finish setting up/);
  const made = { undoable: true, fresh: false, talk: talkSo("done") }, won = async (more) => textOf(part(await drawTalk("overview", { ...made, ...more }), "p-wfrc-won").innerHTML);
  assert.match(await won({ change: ran() }), /^Your first task is done web#41 took one run of 31 minutes\./);
  assert.equal(await won({ change: ran({ endedAt: new Date(Date.UTC(2026, 11, 28)).toISOString() }) }), "", "a day later it is past");
  assert.equal(await won({ change: ran({ outcome: "failed" }) }), "", "one that failed is what needs a person, not this");
  assert.equal(await won({ change: (s) => { ran()(s); s.runs = [s.runs[0], { ...s.runs[0], jobId: "gh-2" }]; } }), "", "nor with a second run");
  assert.equal(await line({ ...made, change: ran() }), "", "and the line to go on with is gone");
});

test("a live update draws what the page did, for every state an operator can be in", async () => {
  for (const [page, more] of [["setup", {}], ["setup-talk", { talk: talkSo("jobs") }], ["setup-talk", { talk: talkSo("look", { place: { forge: "github", connected: true, found: ["acme/web"], repos: ["acme/web"] } }) }], ["overview", { talk: talkSo("where") }]]) {
    const html = await drawTalk(page, more), live = await drawTalk(page, { ...more, live: true });
    // A name is one person's, and a stream is no one's: the hello goes without it there, so those panels are not compared.
    for (const [id, inner] of Object.entries(live)) if (/^p-w(?:suc|frc)-/.test(id) && !["p-wfrc-said"].includes(id)) assert.ok(html.includes(inner), `${page}: ${id}`);
  }
});

test("a sign-in on Set up starts from its button, and the live page keeps the address it was opened with", async () => {
  await trapGlobalFetch(async () => {
    const w = runConsoleScript(CONSOLE_SCRIPT, await SETUP_TALK_DRAW["setup-ask-signin.operator"](), { url: "/setup?login=anthropic" });
    w.document.querySelector("[data-host-login-start] button").click();
    assert.deepEqual(w.fetch.open("/api/setup/login").body, { provider: "anthropic", another: false, terms: false });
    assert.match(w.streams[0].url, /[?&]as=ops\.operator/, "the page says whose it is, as every page does");
    const panel = w.document.getElementById("p-wsuc-signin"), button = panel.querySelector("[data-host-login-start] button");
    w.streams[0].emit("panel", { id: "p-wsuc-signin", html: panel.innerHTML });
    assert.ok(panel.querySelector("[data-host-login-start] button") === button, "an update leaves the steps where they are, button and all");
  });
  for (const [name, queries] of [["setup", ["", "login=anthropic", "login=openai&another=1", "by=hand", "by=key"]], ["setup-talk", ["", "started=github%3Aacme%2Fweb%2341", "done=1"]]]) {
    for (const search of queries) assert.equal(pageQueryString(name, parsePageQuery(name, search).query), search, `${name}?${search}`);
  }
});
const BAR = String(barLike({ title: "Connect GitLab", lines: ["Connect GitLab"], expiresAt: Date.now() + 60_000, now: Date.now(), confirmLabel: "Connect" }));
test("what was sent to connect a forge is saved, so the press after it asks nothing about it", async () => {
  await trapGlobalFetch(async () => {
    const w = runConsoleScript(CONSOLE_SCRIPT, await SETUP_TALK_DRAW["talk-git.operator"](), { url: "/setup/talk" });
    const git = w.document.querySelector('form[data-action="host-forge-connect"]'), next = w.document.querySelector('input[name="question"][value="connected"]').closest("form");
    const set = (name, value) => { git.querySelector(`input[name="${name}"]`).value = value; };
    set("url", "https://git.test"); set("value", "a-token"); w.submit(git);
    await w.fetch.open("/api/act/host-forge-connect/preview").answer(200, { ticket: "t1", action: "host-forge-connect", html: BAR });
    w.document.querySelector("[data-confirm]").click();
    await w.fetch.open("/api/act/host-forge-connect/confirm").answer(200, { ok: true, secretShown: { value: "a".repeat(64), key: "GITLAB_WEBHOOK_SECRET", forge: "GitLab" } });
    assert.match(w.document.getElementById("confirm-slot").textContent, /shown only here, once/);
    w.submit(next);
    await w.fetch.open("/api/act/setup-talk-say/preview").answer(200, { ticket: "t2", action: "setup-talk-say", atOnce: true, html: BAR });
    assert.deepEqual(w.fetch.open("/api/act/setup-talk-say/confirm").body, { ticket: "t2" });
  });
});
test("the button of the picks counts them, and Start leads to what happens now", async () => {
  await trapGlobalFetch(async () => {
    const w = runConsoleScript(CONSOLE_SCRIPT, await SETUP_TALK_DRAW["talk-jobs.operator"](), { url: "/setup/talk" });
    const button = w.document.querySelector("[data-counts-picks]"), box = (k) => w.document.querySelector(`input[name="picks"][value="${k}"]`);
    const press = (k, on) => { box(k).checked = on; box(k).dispatchEvent({ type: "change", bubbles: true }); return button.textContent; };
    assert.equal(button.textContent, "These two");
    assert.equal(press("review", true), "These three"); press("review", false); press("docs", false); assert.equal(press("fix", false), "Pick one");
    press("fix", true); w.submit(button.form ?? w.document.querySelector('form[data-action="setup-talk-say"]'));
    assert.deepEqual(w.fetch.open("/api/act/setup-talk-say/preview").body, { question: "jobs", picks: ["fix"] });
  });
  for (const query of ["login=nope", "another=1", "by=nope", "login=anthropic&another=2"]) assert.ok(parsePageQuery("setup", query).refusal, query);
  for (const query of ["started=nope", "done=2", "x=1"]) assert.ok(parsePageQuery("setup-talk", query).refusal, query);
  assert.deepEqual(parsePageQuery("setup-talk", "started=github%3Aacme%2Fweb%2341").query, { started: "github:acme/web#41" });
  assert.equal(new Set(Object.values(TALK_PICKS).map((p) => p.label)).size, Object.keys(TALK_PICKS).length);
});

test("with names, titles and sentences as people have them, the look and the first task stay under 80 words", async () => {
  const own = "write the minutes of our board meeting each month, and send them round to everybody who was there and to those who were not";
  const all = Object.keys(TALK_PICKS);
  for (const [step, o] of [["look", {}], ["look", { repos: 12 }], ["look", { repos: 12, picks: all, own }], ["look", { repos: 12, picks: all, own, forge: "gitlab" }], ...["github", "gitlab", "azure"].flatMap((forge) => [1, 2, 3].map((repos) => ["look", { repos: forge === "azure" ? 1 : repos, forge }])), ...["github", "gitlab", "forgejo", "azure"].flatMap((forge) => ["poll", null].map((ingest) => ["look", { repos: forge === "azure" ? 1 : 3, picks: ["review", "docs"], own, forge, left: 1, hears: { ingest, repos: "acme-industries/internal-tools-and-scripts,acme-industries/handbook", ours: null } }])), ["task", {}], ["task", { repos: 12, own }], ["task", { forge: "gitlab", own }], ["task", { forge: "gitlab", own, ready: false }]]) {
    const html = await drawLong(step, o), panel = part(html, step === "look" ? "p-wfrc-look" : "p-wfrc-task").innerHTML, said = textOf(panel);
    assert.match(panel, step === "look" ? /data-action="setup-talk-apply"/ : o.ready === false ? /Start comes once mini1 is ready/ : /data-action="task-start"/, "it is the page itself, and no refusal");
    assert.ok(said.split(" ").length <= 80, `${step} ${JSON.stringify({ ...o, picks: o.picks?.length })}: ${said.split(" ").length} words: ${said}`);
  }
});

test("the look says what starts work beside the picks, and folded it still says where it works", async () => {
  const look = async (o) => textOf(part(await drawLong("look", o), "p-wfrc-look").innerHTML);
  assert.match(await look({ hears: { ingest: "webhook", repos: null, ours: null } }), /a label in any repository of pi's App starts work/);
  assert.match(await look({ repos: 1, hears: { ingest: "poll", repos: "acme-industries/customer-portal-1,acme/secret", ours: null } }), /A label in acme\/secret starts work too: POLL_REPOS names it/);
  assert.match(await look({ repos: 1, hears: { ingest: "poll", repos: "acme/secret", ours: null } }), /pi hears nothing of acme-industries\/customer-portal-1 yet\. A label in acme\/secret starts work: POLL_REPOS says so/);
  assert.doesNotMatch(await look({ repos: 1, hears: { ingest: "poll", repos: null, ours: null } }), /starts work|hears nothing/);
  for (const picks of [Object.keys(TALK_PICKS), ["fix"]]) assert.match(part(await drawLong("look", { repos: 12, picks }), "p-wfrc-look").innerHTML, /Where it works[\s\S]*acme-industries\/customer-portal-1[\s\S]*customer-portal-12/);
});

test("no step of the talk is a dead end: an App that was made is gone on with, no repository is read again, and another forge's webhook is named", async () => {
  const made = await SETUP_TALK_DRAW["talk-hub-made.operator"]();
  assert.doesNotMatch(made, /data-action="setup-talk-github"/, "never a second App");
  assert.match(made, /apps\/pi-dispatch-mini1\/installations\/new/); assert.match(made, /name="question" value="connected"/); assert.match(made, /href="\/settings\/connections"/);
  const none = await SETUP_TALK_DRAW["talk-repositories-none.operator"]();
  assert.match(none, /pi may open no repository yet/); assert.match(none, /Read them again/); assert.match(none, /Another place/); assert.doesNotMatch(none, /0 repositories/);
  for (const [forge, says] of [["gitlab", true], ["forgejo", true], ["github", false]]) for (const step of ["look", "task"]) assert.equal(/needs its webhook/.test(await drawLong(step, { forge })), says, `${step} on ${forge}`);
  const set = await drawTalk("setup-talk", { talk: talkSo("where", { place: { forge: "github" } }), github: { id: "c".repeat(32), step: "stopped", reason: "set-already" } });
  assert.match(set, /writes over nothing/); assert.doesNotMatch(set, /answered set-already/);
});

test("a console that ended while it wrote says so on the talk and on Home, with the one button that puts the files back", async () => {
  const html = await SETUP_TALK_DRAW["talk-halfway.operator"]();
  assert.match(html, /<h1>Setting it up was cut short<\/h1>/); assert.equal((html.match(/data-action="setup-talk-undo"/g) ?? []).length, 1); assert.doesNotMatch(html, /Done\./);
  assert.match(await drawTalk("overview", { undoable: true, halfway: true, fresh: false, talk: talkSo("look") }), /Setting it up was cut short/);
});

test("a path with a space or a quote is one word in the command to paste", () => {
  assert.match(LOOK_WORDS["not-git"]("/Users/sam/my notes"), /cd '\/Users\/sam\/my notes' && git init/);
  assert.match(LOOK_WORDS["no-commit"]("/srv/it's"), /cd '\/srv\/it'\\''s' && git add/);
  assert.match(LOOK_WORDS["not-git"]("/srv/notes"), /cd \/srv\/notes && /);
});

test("while an answer is half typed, the next question waits for it, and an open fold of the look stays open", async () => {
  assert.match(await SETUP_TALK_DRAW["talk-look.operator"](), /<details class="wlc-d" data-live-fold><summary>The lines it writes/);
  await trapGlobalFetch(async () => {
    const w = runConsoleScript(CONSOLE_SCRIPT, await SETUP_TALK_DRAW["talk-name.operator"](), { url: "/setup/talk" });
    const next = await drawTalk("setup-talk", { live: true, talk: talkSo("jobs") }), at = (id) => w.document.getElementById(id);
    const field = at("p-wfrc-name").querySelector('input[name="text"]'), was = field.value;
    field.value = "Sa";
    for (const id of ["p-wfrc-jobs", "p-wfrc-name"]) w.streams[0].emit("panel", { id, html: next[id] });
    assert.ok(at("p-wfrc-name").querySelector('input[name="text"]') === field, "what is typed stays");
    assert.equal(at("p-wfrc-jobs").innerHTML.trim(), "", "no second question under it");
    field.value = was;
    w.streams[0].emit("panel", { id: "p-wfrc-jobs", html: next["p-wfrc-jobs"] });
    assert.match(at("p-wfrc-jobs").innerHTML, /What may I take off your hands/, "and it comes once the first is done");
  });
});

test("GitHub's page stays short whatever GitHub's setup ended with", async () => {
  const { GITHUB_APP_REASONS } = await import("@edgehero/pi-dispatch/setup-contract");
  for (const reason of [...GITHUB_APP_REASONS, "set-already", "not-connected", "unreachable", "installations-many"]) for (const slug of [null, "pi-dispatch-build-server-4"]) {
    const html = await drawTalk("setup-talk", { talk: talkSo("where", { place: { forge: "github", ...(slug === null ? {} : { app: slug }) } }), github: { id: "c".repeat(32), step: "stopped", reason, slug } });
    const said = textOf(part(html, "p-wfrc-hub").innerHTML);
    assert.ok(said.split(" ").length <= 80, `${reason}: ${said.split(" ").length} words: ${said}`);
  }
});
