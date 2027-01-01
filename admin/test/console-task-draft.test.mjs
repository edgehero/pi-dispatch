import assert from "node:assert/strict";
import { test } from "node:test";
import { TASK_DRAFT_WHY } from "@edgehero/pi-dispatch/task-draft";
import { pagePanels, pageQueryString, parsePageQuery } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { DRAFT, DRAFTER, NEW_TASK_DRAW, NEW_TASK_MANY, drawNewTask, fromTodo, newTaskData } from "./helpers/new-task-goldens.mjs";
import { Event, fakeStorage, runConsoleScript } from "./helpers/script-dom.mjs";
import { TODO_ID } from "./helpers/todo-acts-goldens.mjs";

// pi's draft of a task on New task's page (issue #1358 part 2, REQ-TASK-DRAFT): where it stands, what it fills and says, and the
// browser's part: what a press sends, and that nothing a person wrote is replaced or lost. The pictures are the goldens'.

const ID = DRAFT.id;
const AT = `/tasks/new?draft=${ID}`;
/** A draft pi found no automation for. */
const NONE_FITS = { ...DRAFT, state: "drafted", title: "T", body: "B", doneWhen: [], costMicros: 1 };
const settle = async (n = 4) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const open = (markup, url = AT, opts = {}) => runConsoleScript(CONSOLE_SCRIPT, markup, { url, ...opts });
const form = (world) => world.document.querySelector("form[data-new-task]");
const field = (world, name) => form(world).querySelector(`[name="${name}"]`);
const words = (world) => form(world).querySelector("[data-nt-words]");
const typed = (world, el, value) => { world.type(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); };
const click = (world, el) => el.dispatchEvent(new Event("click", { bubbles: true }));
const draw = (state) => NEW_TASK_DRAW[`task-draft-${state}.operator`]();
const panelOf = (page) => /<section id="p-wntc-drafts" data-panel>([^]*?)<\/section>/.exec(page)[1];
const texts = (html) => html.replace(/<template[^]*?<\/template>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
/** What the stream brings as pi is done. */
const arrives = async (world) => world.streams[0].emit("panel", { id: "p-wntc-drafts", html: panelOf(await draw("done")) });

test("the address takes a draft by its id alone, and the form is for that draft's repository, or the one the person picked since", async () => {
  assert.deepEqual(parsePageQuery("task-new", new URLSearchParams(`draft=${ID}`)).query, { draft: ID });
  assert.equal(pageQueryString("task-new", { draft: ID, automation: 1 }), `draft=${ID}&automation=2`);
  assert.deepEqual(parsePageQuery("task-new", new URLSearchParams(`draft=${ID}&options=2`)).query, { options: 1, draft: ID });
  assert.equal(pageQueryString("task-new", { draft: ID, options: 1 }), `draft=${ID}&options=2`);
  for (const bad of ["0", "x", "2&options=2", "99999"]) assert.ok(parsePageQuery("task-new", new URLSearchParams(`options=${bad}`)).refusal, bad);
  for (const bad of ["draft=1", "draft=<b>", `draft=${ID}&draft=${ID}`]) assert.ok(parsePageQuery("task-new", new URLSearchParams(bad)).refusal && !parsePageQuery("task-new", new URLSearchParams(bad)).refusal.includes("<b>"), bad);
  const at = async (query, over = {}) => drawNewTask({ query: `draft=${ID}${query}`, drafted: { ...DRAFT, ...over } });
  assert.match(await at(""), /name="repository" value="github:acme\/web"/);
  // Another one picked while pi is at it: its form, and the paid draft still named with its Stop.
  const moved = await at("&project=api&repository=github%3Aacme%2Fapi", { state: "running", startedAt: DRAFT.at });
  assert.match(moved, /name="repository" value="github:acme\/api"/);
  assert.match(texts(panelOf(moved)), /^pi is drafting for acme\/web Up to/);
  assert.match(moved, /data-action="task-draft-stop"/);
  const done = { state: "drafted", title: "T", body: "B", doneWhen: [], costMicros: 1 };
  const ready = await at("&project=api&repository=github%3Aacme%2Fapi", done);
  assert.ok(!/data-nt-draft=/.test(ready), "a draft for another repository fills no form of this one");
  assert.match(ready, /pi&#39;s draft for acme\/web is ready[^]*data-nt-use="elsewhere"/);
});

test("before a press the page says the cost, the model the words go to and what pi reads; with drafts off there is no button, and a task by hand all the same", async () => {
  const page = await drawNewTask({ query: "project=web" });
  assert.match(page, /<button class="btn btn--sm btn--primary" type="submit" form="wn-ask">[^]*?<span data-nt-pics="Draft it, up to \$0\.15">Draft it, up to \$0\.05<\/span><\/button>/);
  assert.match(texts(page), /Write it yourself, free [^]*pi reads only these words and the code of acme\/web, with anthropic\/claude-sonnet-5-5\. pi takes no words that hold a key\./);
  // A model no draft fits inside the cap: no button, the cap it needs, and where to go.
  const short = await draw("short");
  assert.ok(!/wn-ask|Draft it/.test(short) && /data-action="task-create"/.test(short));
  assert.match(texts(short), /The model needs a larger cap One draft with anthropic\/claude-opus-5-5 can cost up to \$0\.07, and a draft may spend \$0\.05 here\. Choose another default model on Settings, or set PI_TASK_DRAFT_COST_USD to at least 0\.07\. You can write the task yourself, which is free\. Open Settings/);
  assert.ok(/Draft it/.test(await drawNewTask({ query: "project=web", drafter: { ...DRAFTER, needsMicros: null } })), "nothing is said of a model whose price is not known here");
  const bound = { subscriptionAuth: { state: "ready", partial: false, connections: [{ id: "claude-main", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini2", active: true, state: "connected", compatibility: "verified", extraUsageCreditMicros: null }] } };
  assert.ok(/Draft it/.test(await drawNewTask({ query: "project=web", drafter: { ...DRAFTER, needsMicros: 62_535 }, snapshot: bound })), "nor of one on a subscription, whose calls no cap judges");
  for (const state of ["off", "unset"]) {
    const off = await draw(state);
    assert.ok(!/wn-ask|Draft it/.test(off) && /data-action="task-create"/.test(off), state);
  }
  // No one but an operator on a console that takes changes is shown one, or a draft.
  for (const over of [{ role: "viewer" }, { readOnly: true }]) assert.ok(!/wn-ask|clicked twice/.test(await drawNewTask({ query: `draft=${ID}`, drafted: DRAFT, ...over })), JSON.stringify(over));
  for (const role of ["viewer", "agent"]) assert.equal((await newTaskData({ query: `draft=${ID}`, drafted: DRAFT, who: { role, readOnly: false, live: true } })).data.newTask, null, role);
});

test("every end says what it cost and leaves the person's words where they were, with the form to go on in", async () => {
  const said = {};
  for (const state of ["pending", "running", "stopped", "expired", "lost", ...TASK_DRAFT_WHY.map((why) => `failed-${why}`)]) {
    const page = await draw(state);
    assert.match(page, /data-nt-words>The export button can be clicked twice[^<]*<\/textarea>/, state);
    assert.ok(/name="body"/.test(page) && !/data-nt-draft=/.test(page), `${state}: a task by hand`);
    said[state] = texts(panelOf(page));
    const over = !["pending", "running"].includes(state);
    assert.equal(/Draft again, up to \$0\.05/.test(said[state]), over, state);
    assert.equal(/data-action="task-draft-stop"/.test(page), !over, state);
  }
  assert.match(said.running, /^pi is drafting Up to \$0\.05, about half a minute\. You can write it yourself meanwhile\./);
  assert.match(await draw("running"), /#i-edit"><\/use><\/svg><span>pi is drafting/, "with its mark");
  assert.match(said.lost, /mini1 took it and said nothing more\. Its whole cap, \$0\.05, counts as spent, and nothing asks again by itself/);
  for (const free of ["stopped", "expired"]) assert.match(said[free], /nothing was spent/, free);
  for (const why of ["budget", "changed", "secret", "image", "repository"]) assert.match(said[`failed-${why}`], /[Nn]othing was bought/, why);
  for (const why of ["cap", "no-draft", "model", "bound"]) assert.match(said[`failed-${why}`], /It cost \$0\.04 \./, why);
  for (const [why, way] of [["repository", "/settings/connections"], ["model", "/settings/connections"], ["image", "/fleet"]]) assert.match(panelOf(await draw(`failed-${why}`)), new RegExp(`href="${way}"`), why);
  assert.match(texts(panelOf(await drawNewTask({ query: `draft=${ID}`, drafted: { ...DRAFT, state: "failed", why: "cap", costMicros: 0 } }))), /The cap had no room for a draft One with anthropic\/claude-sonnet-5-5 could have gone past \$0\.05 , so none was asked for and nothing was spent\./);
  assert.match(said["failed-stopped"], /Its whole cap, \$0\.05 , counts as spent/, "an end whose cost nobody said");
  assert.match(texts(panelOf(await drawNewTask({ query: `draft=${ID}`, drafted: { ...DRAFT, state: "failed", why: "stopped", costMicros: 0 } }))), /Its container never started, so nothing was spent\./);
  assert.equal(new Set(Object.values(said)).size, Object.keys(said).length, "each in its own words");
  assert.match(texts(panelOf(await draw("gone"))), /no longer kept/);
  assert.match(texts(panelOf(await draw("unread"))), /could not be read/);
});

test("a draft fills the form as text, picks an automation only where it is still the one pi was shown, and names what its text would do by itself", async () => {
  const page = await draw("done");
  assert.match(page, /<form [^>]*data-nt-draft="fedcba9876543210"/);
  assert.match(page, /<textarea[^>]* name="title"[^>]*>Export button: show it is busy, and ignore a second click<\/textarea>/);
  assert.match(page, /name="doneWhen"[^>]*>The button shows a spinner while an export runs\.\nA second click/);
  // Issue #1698: Add this to it has a form of its own, whose fields hold nothing until it is pressed.
  const form = page.slice(page.indexOf("data-nt-draft="), page.indexOf("</form>", page.indexOf("data-nt-draft=")));
  assert.equal([...form.matchAll(/name="body"/g)].length, 1, "the person's words are beside it, and are not what is created");
  assert.match(texts(page), /Done by frontend-fix \(Trigger 2\) [^]*? pi suggested this automation\. Costs at most /);
  assert.match(texts(page), /It cost \$0\.01 of its \$0\.05 cap\./);
  assert.match(page, /It cost <span title="\$0\.012">/, "the whole amount on hover");
  const hostile = await drawNewTask({ query: `draft=${ID}`, drafted: { ...DRAFT, state: "drafted", title: '"><img src=x>', body: "</textarea><script>x</script>", doneWhen: ["<b>"], costMicros: 1 } });
  assert.ok(!/<img|<script>x|<b>"/.test(hostile.replace(/<template data-pics-one>[^]*?<\/template>/, "")) && hostile.includes("&lt;/textarea&gt;&lt;script&gt;"));
  const marked = await draw("marked");
  assert.match(marked, /name="automation" value="3"/);
  assert.match(texts(marked), /It says Closes #512 a pull request that repeats it would close that: take it out if you do not mean it[^]*It names @mona and @acme\/web-team GitHub tells/);
  assert.match(texts(marked), /It may have cost its whole cap, \$0\.05 \./);
  // Where pi placed it with none, or with one that is another by now, none is picked and nothing can be started until a person does.
  for (const [state, says] of [["none-fits", /No automation of web fits it pick one under Done by, or only open the issue/], ["stale", /The automation pi picked changed since pick one under Done by/]]) {
    const none = await draw(state);
    assert.match(texts(none), says, state);
    assert.ok(!/name="(?:automation|digest|start)"/.test(none) && !/>Create task</.test(none) && /data-new-task-go="automation"[^>]*><option value="" selected>pick one/.test(none), state);
  }
  const many = (automation) => drawNewTask({ query: `draft=${ID}`, triggers: NEW_TASK_MANY, drafted: { ...DRAFT, project: "billing", member: "github:acme/billing", state: "drafted", title: "t", body: "", doneWhen: [], automation } });
  assert.match(await many({ index: 3, digest: "d".repeat(64) }), /The automation pi picked changed since[^]*data-new-task-go="automation"[^>]*><option value="" selected>/, "another entry stands in its place now, so it is not the one");
  assert.match(await drawNewTask({ query: `draft=${ID}&automation=2`, drafted: { ...DRAFT, state: "drafted", title: "t", body: "", doneWhen: [] } }), /name="automation" value="1"[^]*You picked this one\. pi found none that fits\./, "what the person picks is picked");
  assert.ok(!/data-action="task-create"/.test(await draw("moved")), "its repository left the project: pick again");
});

test("a draft says how many of the pictures pi saw and why no more, and that the run gets them all; nothing where it saw each (issue #1697)", async () => {
  const pictures = [1, 2, 3, 4].map((n) => ({ id: `task-${String(n).repeat(32)}`, digest: String(n).repeat(64), type: "image/png", width: 40, height: 30, bytes: 600 }));
  const said = async (over) => texts(await drawNewTask({ query: `draft=${ID}`, drafted: { ...DRAFT, state: "drafted", title: "t", body: "b", doneWhen: [], costMicros: 1, capMicros: 150_000, pictures, ...over } }));
  assert.match(await said({ saw: 3, sawWhy: "cost" }), /pi saw 3 of the 4 pictures for it: the rest did not fit in \$0\.15\. The run gets them all\./);
  assert.match(await said({ saw: 0, sawWhy: "model" }), /pi saw none of the pictures for it: anthropic\/[a-z0-9-]+ can&#39;t look at pictures\. The run gets them all\./);
  assert.match(await said({ saw: 0, sawWhy: "image", host: "mini1" }), /none of the pictures for it: the job image on mini1 is older than this\./);
  assert.match(await said({ saw: 0, sawWhy: "cost", pictures: pictures.slice(0, 1) }), /pi did not see the picture for it: it did not fit in \$0\.15\. The run gets it\./);
  assert.match(await said({ saw: 2, sawWhy: "gone" }), /2 of the 4 pictures for it: the rest were not kept any more\.(?! The run gets)/);
  assert.match(await said({ saw: 3, sawWhy: "gone" }), /3 of the 4 pictures for it: the rest was not kept any more\.(?! The run gets)/);
  assert.match(await said({ saw: 0, sawWhy: "gone", pictures: pictures.slice(0, 1) }), /pi did not see the picture for it: it was not kept any more\.(?! The run gets)/);
  assert.match(await said({ saw: 0, sawWhy: "unread" }), /none of the pictures for it: they could not be read just then\. The run gets them all\./);
  for (const all of [{ saw: 4 }, { pictures: undefined }]) assert.doesNotMatch(await said(all), /pi (?:saw|did not see)/);
});

test("what looked like a key in the repository and was kept from pi is said beside the draft, and nothing where none was", async () => {
  const page = (heldBack) => drawNewTask({ query: `draft=${ID}`, drafted: { ...NONE_FITS, ...(heldBack && { heldBack }) } });
  assert.match(texts(await page(true)), /cap\. What looks like a key in acme\/web was kept from pi\./);
  assert.ok(!/looks like a key/.test(await page(false)));
});

test("the stream draws the panel the page has, and only the panel: the form it stands over is never swapped", async () => {
  for (const drafted of [DRAFT, { ...DRAFT, state: "lost", host: "mini1", startedAt: DRAFT.at }]) {
    const { query, data } = await newTaskData({ query: `draft=${ID}`, drafted, who: { live: true, readOnly: false } });
    const panels = await pagePanels("task-new", { query, session: { name: "ops", role: "operator" }, data, readOnly: false });
    assert.deepEqual(panels.map((p) => p.id).filter((id) => id.startsWith("p-wntc")), ["p-wntc-drafts", "p-wntc-steps"]);
    assert.ok((await drawNewTask({ query: `draft=${ID}`, drafted })).includes(panels[0].html) && !/<textarea|<input class/.test(panels[0].html));
  }
});

test("a press sends the words as they stand in the box, for the repository of the form, and the browser follows the draft it is told of", async () => {
  const sent = [];
  let answer = { status: 200, body: { ticket: "t".repeat(43), html: '<div class="confirm"><button type="button" data-confirm>Draft it</button></div>' } };
  const fetch = (url, opts) => {
    sent.push([String(url), JSON.parse(opts.body)]);
    const a = answer;
    return Promise.resolve({ status: a.status, ok: a.status === 200, json: () => Promise.resolve(a.body), headers: { get: () => null } });
  };
  const sessionStorage = fakeStorage();
  const world = open(await drawNewTask({ query: "project=web" }), "/tasks/new?project=web", { fetch, sessionStorage });
  typed(world, words(world), "The button\nis clicked twice");
  typed(world, field(world, "title"), "Mine");
  const ask = world.document.querySelector("#wn-ask");
  const button = world.document.querySelector('button[form="wn-ask"]');
  world.submit(ask, button);
  assert.equal(world.document.querySelector("[data-slot-title]").textContent, "Previewing: Draft it, up to $0.05", "by its button's words, though it stands outside its form");
  await settle();
  assert.deepEqual(sent[0], ["/api/act/task-draft/preview", { project: "web", repository: "github:acme/web", words: "The button\nis clicked twice" }], "and nothing else of the form");
  assert.equal(world.document.querySelector("#confirm-slot").hidden, false);
  // Looked at again after another word: those words, not the first.
  typed(world, words(world), "Only this");
  world.submit(ask, button);
  await settle();
  assert.equal(sent[1][1].words, "Only this");
  answer = { status: 200, body: { ok: true, taskDraft: ID, html: "" } };
  click(world, world.document.querySelector("[data-confirm]"));
  await settle(6);
  assert.deepEqual([sent.at(-1)[0], world.location.assigned], ["/api/act/task-draft/confirm", [AT]]);
  // Its page says first what was done, as any page after a change does (`reloadDone`).
  const flash = { kind: "task-draft", target: "github:acme/web", at: Date.parse(DRAFT.at), by: "ops", auditSeq: 14, summary: "Asked a machine to let pi draft a task", undo: "Stop it while it is at it.", inverse: null };
  const landed = open(await drawNewTask({ query: `draft=${ID}`, drafted: DRAFT, flash }), AT, { sessionStorage });
  assert.equal(landed.document.activeElement.textContent, flash.summary);
  // Asked again with an option set: the next page is for the automation it was set on, which is not said to be picked; with one picked, for that.
  for (const [at, set, to] of [["/tasks/new?project=web", "15", `${AT}&options=2`], ["/tasks/new?project=web&automation=2", "", `${AT}&automation=2`], ["/tasks/new?project=web", "", AT]]) {
    const next = open(await drawNewTask({ query: at.split("?")[1] }), at, { fetch });
    typed(next, words(next), "w");
    if (set !== "") typed(next, field(next, "maxTurns"), set);
    answer = { status: 200, body: { ticket: "t".repeat(43), html: '<button type="button" data-confirm>Draft it</button>' } };
    next.submit(next.document.querySelector("#wn-ask"), next.document.querySelector('button[form="wn-ask"]'));
    await settle();
    answer = { status: 200, body: { ok: true, taskDraft: ID, html: "" } };
    click(next, next.document.querySelector("[data-confirm]"));
    await settle(6);
    assert.deepEqual(next.location.assigned, [to]);
  }
  for (const bad of ["x", "../runs", null]) {
    const other = open(await drawNewTask({ query: "project=web" }), "/tasks/new?project=web", { fetch });
    typed(other, words(other), "w");
    answer = { status: 200, body: { ticket: "t".repeat(43), html: '<button type="button" data-confirm>Draft it</button>' } };
    other.submit(other.document.querySelector("#wn-ask"), other.document.querySelector('button[form="wn-ask"]'));
    await settle();
    answer = { status: 200, body: { ok: true, taskDraft: bad, html: "" } };
    click(other, other.document.querySelector("[data-confirm]"));
    await settle(6);
    assert.deepEqual(other.location.assigned, [], String(bad));
  }
});

test("a draft that arrives opens by itself only where nothing was written meanwhile; else it says it is there and waits", async () => {
  const running = await draw("running");
  const untouched = open(running);
  await arrives(untouched);
  assert.equal(untouched.location.reloads, 1);
  const ready = (world) => /pi's draft is ready/.test(world.document.querySelector("#p-wntc-drafts").textContent);
  for (const [name, value] of [["title", "Mine"], ["doneWhen", "It works"], ["body", "Other words"]]) {
    const tab = fakeStorage();
    const world = open(running, AT, { sessionStorage: tab });
    typed(world, field(world, name), value);
    assert.equal(ready(world), false);
    await arrives(world);
    assert.deepEqual([world.location.reloads, ready(world), field(world, name).value], [0, true, value], name);
    assert.equal(world.document.querySelector("#p-wntc-drafts a[href]").getAttribute("href"), AT);
    // Opened, it is in the form, and what was written waits to be put back.
    const then = open(await draw("done"), AT, { sessionStorage: tab });
    assert.match(field(then, "title").value, /^Export button/);
    const mine = then.document.querySelector("[data-nt-mine]");
    assert.equal(mine.hidden, false, name);
    click(then, then.document.querySelector("[data-nt-put-back]"));
    assert.deepEqual([field(then, name).value, mine.hidden], [value, true]);
    assert.equal(field(open(await draw("done"), AT, { sessionStorage: tab }), name).value, value, "and stays put back");
  }
  // The line of It came back is the console's own (issue #1698): with that alone nothing of theirs is put by.
  const tab = fakeStorage();
  const one = open(running, AT, { sessionStorage: tab });
  typed(one, field(one, "doneWhen"), "A test fails without the fix and passes with it.");
  await arrives(one);
  assert.equal(open(await draw("done"), AT, { sessionStorage: tab }).document.querySelector("[data-nt-mine]").hidden, true);
  // While a preview is open the page stays too: a reload would take it away.
  const busy = open(running);
  busy.submit(form(busy));
  await arrives(busy);
  assert.deepEqual([busy.location.reloads, ready(busy)], [0, true]);
  // A page drawn with the draft loads nothing again, and says it is ready nowhere.
  const there = open(await draw("done"));
  await arrives(there);
  assert.deepEqual([there.location.reloads, ready(there), there.document.querySelector("[data-nt-mine]").hidden], [0, false, true]);
});

test("what is changed in a draft is kept in the tab as an edit of that draft, an emptied field too, and is no edit of another", async () => {
  const done = await draw("done");
  const tab = fakeStorage();
  const one = open(done, AT, { sessionStorage: tab });
  typed(one, field(one, "title"), "Better");
  typed(one, field(one, "doneWhen"), "");
  typed(one, words(one), "My words, again");
  const two = open(done, AT, { sessionStorage: tab });
  assert.deepEqual([field(two, "title").value, field(two, "doneWhen").value, words(two).value], ["Better", "", "My words, again"]);
  assert.equal(two.document.querySelector("[data-nt-mine]").hidden, true, "an edit of the draft is no text of before it");
  const other = open(done.replaceAll(ID, "0000000000000001"), "/tasks/new?draft=0000000000000001", { sessionStorage: tab });
  assert.match(field(other, "title").value, /^Export button/);
  // Another automation is for the same draft; another project leaves it, with the person's own words and never pi's.
  const marked = await draw("marked");
  const pick = (go, value) => {
    const t = fakeStorage();
    const world = open(marked, AT, { sessionStorage: t });
    typed(world, field(world, "title"), "Better");
    const list = world.document.querySelector(`[data-new-task-go="${go}"]`);
    list.value = value;
    list.dispatchEvent(new Event("change", { bubbles: true }));
    return [world.location.assigned.at(-1), JSON.parse(t.getItem("pd-new-task")), JSON.parse(t.getItem("pd-new-task-left"))?.drafts];
  };
  const [automation, kept] = pick("automation", "1");
  assert.deepEqual([automation, kept.draft.of, kept.fields.title], [`/tasks/new?draft=${ID}&project=billing&repository=github%3Aacme%2Fbilling&automation=2`, ID, "Better"]);
  const [project, left, waits] = pick("project", "web");
  assert.deepEqual([project, left.draft, left.fields.title], ["/tasks/new?project=web", undefined, undefined]);
  assert.equal(left.fields.body, DRAFT.words);
  assert.deepEqual(waits.map((d) => [d.draft.of, d.fields.title]), [[ID, "Better"]], "what they changed in the draft stays with the draft");
});

test("a changed draft takes nothing from New task, and New task nothing from a changed draft (issue #1881)", async () => {
  const plain = await drawNewTask({ query: "project=web" });
  const done = await draw("done");
  const OTHER = "0000000000000001";
  const at = (id) => `/tasks/new?draft=${id}`;
  const tab = fakeStorage();
  const own = () => open(plain, "/tasks/new?project=web", { sessionStorage: tab });
  const drafted = (id = ID) => open(done.replaceAll(ID, id), at(id), { sessionStorage: tab });
  const first = own();
  typed(first, field(first, "title"), "Mine");
  const one = drafted();
  typed(one, field(one, "title"), "Better");
  const two = drafted(OTHER);
  assert.match(field(two, "title").value, /^Export button/, "an edit of one draft is none of another");
  typed(two, field(two, "title"), "Other");
  // New task without a draft has what was being written there, and a letter more keeps it all.
  const back = own();
  assert.equal(field(back, "title").value, "Mine");
  typed(back, field(back, "title"), "Mine too");
  assert.equal(field(own(), "title").value, "Mine too");
  // And each draft is as it was left, whichever was opened last.
  assert.deepEqual([field(drafted(), "title").value, field(drafted(OTHER), "title").value], ["Better", "Other"]);
  assert.equal(field(own(), "title").value, "Mine too");
  // Once the words are given up, the drafts still have theirs; once a draft is, its own go with it.
  const given = own();
  click(given, given.document.querySelector("[data-new-task-drop]"));
  assert.equal(field(own(), "title").value, "");
  const gone = drafted();
  assert.equal(field(gone, "title").value, "Better");
  click(gone, gone.document.querySelector("[data-new-task-drop]"));
  assert.match(field(drafted(), "title").value, /^Export button/);
  assert.equal(field(drafted(OTHER), "title").value, "Other");
});

test("Cancel in a draft, or the task made of it, gives up that draft's words alone, and a sentence on Home leaves a changed draft as it is (issue #1881)", async () => {
  const plain = await drawNewTask({ query: "project=web" }), done = await draw("done");
  const own = (tab) => open(plain, "/tasks/new?project=web", { sessionStorage: tab });
  // A page of the same person's, with another part in the place of the form.
  const instead = (part) => String(plain).replace(/<form [^>]*data-new-task[^]*?<\/form>/, part);
  const begun = (changes) => {
    const tab = fakeStorage(), first = own(tab);
    typed(first, field(first, "title"), "Mine");
    const world = open(done, AT, { sessionStorage: tab });
    if (changes) typed(world, field(world, "title"), "Better");
    return { tab, world };
  };
  for (const changes of [true, false]) {
    const { tab, world } = begun(changes);
    click(world, world.document.querySelector("[data-new-task-drop]"));
    assert.equal(field(own(tab), "title").value, "Mine", `changed: ${changes}`);
    assert.match(field(open(done, AT, { sessionStorage: tab }), "title").value, /^Export button/, "what was changed in the draft is given up");
  }
  const made = begun(true), kept = JSON.parse(made.tab.getItem("pd-new-task"));
  made.tab.setItem("pd-new-task", JSON.stringify({ ...kept, ask: "0".repeat(16) }));
  open(instead('<section data-new-task-end="made"></section>'), `/tasks/new?ask=${"0".repeat(16)}`, { sessionStorage: made.tab });
  assert.equal(field(own(made.tab), "title").value, "Mine");
  // The words the draft was asked for with are that task, and do not come back once it is made or given up.
  const asked = fakeStorage();
  asked.setItem("pd-new-task", JSON.stringify({ person: "ops.operator", fields: { title: "Said", body: DRAFT.words }, asked: ID }));
  const of = open(done, AT, { sessionStorage: asked });
  click(of, of.document.querySelector("[data-new-task-drop]"));
  assert.deepEqual([field(own(asked), "title").value, field(own(asked), "body").value], ["", ""]);
  const { tab } = begun(true);
  const home = open(instead('<form data-new-task-from action="/tasks/new"><input data-nt-said></form>'), "/", { sessionStorage: tab });
  home.document.querySelector("[data-nt-said]").value = "Something new";
  home.submit(home.document.querySelector("form[data-new-task-from]"));
  assert.equal(field(own(tab), "body").value, "Something new");
  assert.equal(field(open(done, AT, { sessionStorage: tab }), "title").value, "Better");
  // So does the way back to what is put by.
  const by = fakeStorage(), put = (title, aside) => ({ person: "ops.operator", fields: { title }, ...(aside ? { aside } : {}) });
  by.setItem("pd-new-task", JSON.stringify(put("Mine", put("Earlier"))));
  const there = open(done, AT, { sessionStorage: by });
  typed(there, field(there, "title"), "Better");
  click(there, there.document.querySelector("[data-nt-aside-back]"));
  assert.equal(field(own(by), "title").value, "Earlier");
  assert.equal(field(open(done, AT, { sessionStorage: by }), "title").value, "Better");
  const again = own(by);
  click(again, again.document.querySelector("[data-nt-aside-back]"));
  assert.equal(field(own(by), "title").value, "Mine");
});

/** One tab of one person: New task, pi's draft in it, and the page that says that a task was made. */
async function tabOf() {
  const plain = await drawNewTask({ query: "project=web" }), done = await draw("done"), tab = fakeStorage(), OTHERS = ["1", "2", "3", "4", "5", "6"].map((n) => n.padStart(16, "0"));
  const own = () => open(plain, "/tasks/new?project=web", { sessionStorage: tab });
  const drafted = (id = ID) => open(done.replaceAll(ID, id), `/tasks/new?draft=${id}`, { sessionStorage: tab });
  const made = (id) => open(String(plain).replace(/<form [^>]*data-new-task[^]*?<\/form>/, '<section data-new-task-end="made"></section>'), `/tasks/new?ask=${id}`, { sessionStorage: tab });
  /** What a press on Create leaves: the words on top are that ask's from then on (the preview's own tests hold that it does). */
  const sent = (id) => tab.setItem("pd-new-task", JSON.stringify({ ...JSON.parse(tab.getItem("pd-new-task")), ask: id }));
  const write = (world, name, value) => typed(world, field(world, name), value);
  const drop = (world) => click(world, world.document.querySelector("[data-new-task-drop]"));
  const offers = (world) => world.document.querySelector("[data-nt-mine]").hidden === false;
  return { tab, own, drafted, made, sent, write, drop, offers, OTHERS, title: (world) => field(world, "title").value };
}
const SENT = "a".repeat(16);

test("words that were sent, given up or cleared in New task are offered by no draft again (issue #1881)", async () => {
  for (const end of ["sent", "given up", "cleared"]) {
    const t = await tabOf();
    t.write(t.own(), "title", "Mine");
    const one = t.drafted();
    assert.equal(t.offers(one), true);
    t.write(one, "title", "Better");
    const back = t.own();
    assert.equal(t.title(back), "Mine");
    if (end === "sent") { t.sent(SENT); t.made(SENT); }
    else if (end === "given up") t.drop(back);
    else t.write(back, "title", "");
    const again = t.drafted();
    assert.deepEqual([t.title(again), t.offers(again)], ["Better", false], end);
    t.drop(again);
    assert.equal(t.title(t.own()), "", end);
  }
});

test("a task that is made takes its own words with it and no others, wherever they wait by then (issue #1881)", async () => {
  // A draft was sent, and New task opened before the page that says so.
  const t = await tabOf();
  t.write(t.own(), "title", "Mine");
  t.write(t.drafted(), "title", "Better");
  t.sent(SENT);
  assert.equal(t.title(t.own()), "Mine");
  t.made(SENT);
  assert.equal(t.title(t.own()), "Mine", "not what was sent");
  const after = t.drafted();
  assert.match(t.title(after), /^Export button/, "the draft's changes are that task");
  // The person's own were sent, and the draft opened before that page: they are that task, and the draft is not.
  const u = await tabOf();
  u.write(u.own(), "title", "Mine");
  u.sent(SENT);
  u.write(u.drafted(), "title", "Better");
  u.made(SENT);
  const on = u.drafted();
  assert.deepEqual([u.title(on), u.offers(on)], ["Better", false]);
  // And with the draft left at its own address by then.
  const v = await tabOf();
  v.write(v.own(), "title", "Mine");
  v.write(v.drafted(), "title", "Better");
  v.own();
  v.sent(SENT);
  v.write(v.drafted(v.OTHERS[0]), "title", "Other");
  v.made(SENT);
  assert.deepEqual([v.offers(v.drafted(v.OTHERS[0])), v.title(v.own())], [false, ""]);
  assert.equal(v.title(v.drafted()), "Better");
});

test("what a draft was asked with, and what was put back in it, are that draft's task and go with it once it is made (issue #1881)", async () => {
  const words = (t) => { const world = t.own(); return [t.title(world), field(world, "body").value]; };
  // The sentence it was asked with. New task is opened before the page that says so.
  const t = await tabOf();
  t.tab.setItem("pd-new-task", JSON.stringify({ person: "ops.operator", fields: { body: DRAFT.words }, asked: ID }));
  t.write(t.drafted(), "title", "Better");
  t.sent(SENT);
  assert.deepEqual(words(t), ["", DRAFT.words], "it is not made yet");
  t.made(SENT);
  assert.deepEqual(words(t), ["", ""]);
  // Words put back in the draft: sent from it after a look at New task, and looked at after it was sent.
  for (const looks of ["before", "after"]) {
    const u = await tabOf();
    u.write(u.own(), "title", "Mine");
    const draft = u.drafted();
    click(draft, draft.document.querySelector("[data-nt-put-back]"));
    assert.equal(u.title(draft), "Mine");
    if (looks === "before") { u.own(); assert.equal(u.offers(u.drafted()), false, "they stand in it"); }
    u.sent(SENT);
    if (looks === "after") assert.equal(u.title(u.own()), "Mine");
    u.made(SENT);
    assert.deepEqual(words(u), ["", ""], looks);
  }
  // Sent from a draft that was left once before, and another To do opened since: no older copy of what was sent comes back.
  const v = await tabOf();
  v.write(v.drafted(), "title", "Better");
  v.own();
  v.write(v.drafted(), "title", "Best");
  v.sent(SENT);
  open(await drawNewTask(fromTodo()), `/tasks/new?todo=${TODO_ID}`, { sessionStorage: v.tab });
  v.made(SENT);
  assert.match(v.title(v.drafted()), /^Export button/);
});

test("a picture added in New task, and a field emptied there, are what the draft puts by as it is opened again (issue #1881)", async () => {
  const PICTURE = [{ id: "c".repeat(32), name: "late.png" }];
  const kept = (t) => JSON.parse(t.tab.getItem("pd-new-task"));
  const add = (t) => t.tab.setItem("pd-new-task", JSON.stringify({ ...kept(t), fields: { ...kept(t).fields, pictures: PICTURE } }));
  for (const putBack of [true, false]) {
    const t = await tabOf();
    if (putBack) t.write(t.own(), "title", "Mine");
    else t.tab.setItem("pd-new-task", JSON.stringify({ person: "ops.operator", fields: { body: DRAFT.words }, asked: ID }));
    const draft = t.drafted();
    if (putBack) click(draft, draft.document.querySelector("[data-nt-put-back]"));
    else t.write(draft, "title", "Better");
    t.own();
    add(t);
    const again = t.drafted();
    assert.equal(t.offers(again), true, `put back: ${putBack}`);
    assert.deepEqual(kept(t).draft.mine.pictures, PICTURE);
  }
  const u = await tabOf();
  u.write(u.own(), "title", "Mine");
  u.write(u.own(), "body", "A text");
  const draft = u.drafted();
  click(draft, draft.document.querySelector("[data-nt-put-back]"));
  u.write(u.own(), "body", "");
  u.drafted();
  const back = u.own();
  assert.deepEqual([u.title(back), field(back, "body").value], ["Mine", ""]);
});

test("Write it yourself takes nothing along that was said of the draft (issue #1881)", async () => {
  const t = await tabOf();
  t.write(t.own(), "title", "Mine");
  t.write(t.drafted(), "title", "Better");
  const kept = JSON.parse(t.tab.getItem("pd-new-task"));
  t.tab.setItem("pd-new-task", JSON.stringify({ ...kept, back: { one: { ref: "github:acme/web#97" }, of: "x" }, not: ["github:acme/web#12"] }));
  const draft = t.drafted();
  click(draft, draft.document.querySelector("a[data-nt-own]"));
  const mine = JSON.parse(t.tab.getItem("pd-new-task"));
  assert.deepEqual([mine.fields.title, mine.back, mine.not], ["Mine", undefined, undefined]);
});

test("a draft's own sentence never goes under a title of the person's, and giving the draft up leaves theirs (issue #1881)", async () => {
  const t = await tabOf();
  t.write(t.own(), "title", "Mine");
  t.drafted();
  const back = t.own();
  assert.deepEqual([t.title(back), field(back, "body").value], ["Mine", ""]);
  t.write(back, "title", "Mine too");
  const world = t.drafted();
  t.write(world, "title", "Better");
  t.drop(world);
  assert.deepEqual([t.title(t.own()), field(t.own(), "body").value], ["Mine too", ""]);
});

test("what was said of a draft is said of no other words: not the task that came back, nor what is not the same (issue #1881)", async () => {
  const t = await tabOf();
  t.write(t.own(), "title", "Mine");
  t.write(t.drafted(), "title", "Better");
  const kept = JSON.parse(t.tab.getItem("pd-new-task")), back = { one: { ref: "github:acme/web#97" }, of: "x" };
  t.tab.setItem("pd-new-task", JSON.stringify({ ...kept, back, not: ["github:acme/web#12"] }));
  assert.equal(field(t.own(), "doneWhen").value, "", "no line of it stands under Done when");
  const mine = JSON.parse(t.tab.getItem("pd-new-task"));
  assert.deepEqual([mine.back, mine.not], [undefined, undefined]);
  t.drafted();
  const again = JSON.parse(t.tab.getItem("pd-new-task"));
  assert.deepEqual([again.back?.one, again.not], [back.one, ["github:acme/web#12"]], "and the draft still has both");
  t.own();
  assert.equal(JSON.parse(t.tab.getItem("pd-new-task")).back, undefined);
});

test("only a draft that was changed takes a place among the last few, and it is there again after five more that were only read (issue #1881)", async () => {
  const t = await tabOf();
  t.write(t.drafted(), "title", "Better");
  for (const id of t.OTHERS) { t.own(); t.drafted(id); }
  t.own();
  assert.equal(JSON.parse(t.tab.getItem("pd-new-task-left")).drafts.length, 1);
  assert.equal(t.title(t.drafted()), "Better");
  for (const id of t.OTHERS) { t.own(); t.write(t.drafted(id), "title", `Changed ${id}`); }
  t.own();
  assert.deepEqual(JSON.parse(t.tab.getItem("pd-new-task-left")).drafts.map((one) => one.draft.of), t.OTHERS.slice(-5), "five at most");
});

test("the changed drafts of a tab are one person's: another finds none and leaves none of them behind, and a sign-out takes them along (issue #1881)", async () => {
  const t = await tabOf();
  t.write(t.drafted(), "title", "Better");
  t.own();
  // As a tab somebody else worked in before this person.
  t.tab.setItem("pd-new-task-left", JSON.stringify({ ...JSON.parse(t.tab.getItem("pd-new-task-left")), person: "sam.operator" }));
  assert.match(t.title(t.drafted()), /^Export button/);
  assert.equal(t.tab.getItem("pd-new-task-left"), null, "nor do they stay in the tab");
  const u = await tabOf();
  u.write(u.drafted(), "title", "Better");
  const world = u.own();
  assert.ok(u.tab.getItem("pd-new-task-left").includes("Better"));
  const out = world.document.getElementById("logout");
  assert.ok(out, "the page has its Sign out");
  click(world, out);
  await world.fetch.open("/logout").answer(200, { ok: true });
  await settle(8);
  assert.deepEqual([u.tab.getItem("pd-new-task"), u.tab.getItem("pd-new-task-left")], [null, null]);
});

test("a tab that was open since before an upgrade keeps the one draft it had left (issue #1881)", async () => {
  const t = await tabOf();
  t.tab.setItem("pd-new-task", JSON.stringify({ person: "ops.operator", fields: { title: "Mine" }, left: { fields: { title: "Better" }, draft: { of: ID, words: DRAFT.words, mine: null } } }));
  assert.equal(t.title(t.own()), "Mine");
  assert.equal(t.title(t.drafted()), "Better");
});

test("New task after a draft that was asked for there has the words it was asked with (issue #1881)", async () => {
  const tab = fakeStorage();
  tab.setItem("pd-new-task", JSON.stringify({ person: "ops.operator", fields: { body: DRAFT.words }, asked: ID }));
  const world = open(await draw("done"), AT, { sessionStorage: tab });
  typed(world, field(world, "title"), "Better");
  const plain = open(await drawNewTask({ query: "project=web" }), "/tasks/new?project=web", { sessionStorage: tab });
  assert.deepEqual([field(plain, "title").value, field(plain, "body").value], ["", DRAFT.words]);
});

test("Write it yourself and Draft again bring back the person's own words and what they wrote before, never pi's text, and what they changed in the draft waits at it", async () => {
  const done = await draw("done");
  const leave = (change = () => {}, kept = null) => {
    const tab = fakeStorage();
    if (kept) tab.setItem("pd-new-task", JSON.stringify({ person: "ops.operator", fields: kept }));
    const world = open(done, AT, { sessionStorage: tab });
    change(world);
    click(world, world.document.querySelector("[data-nt-own]"));
    return { tab, fields: JSON.parse(tab.getItem("pd-new-task")).fields };
  };
  assert.deepEqual(leave().fields, { body: DRAFT.words });
  // Whatever they changed in pi's text, and whether they had put theirs back.
  const edits = (world) => { typed(world, field(world, "title"), "Better"); typed(world, field(world, "body"), "pi wrote this and I changed it"); };
  const changed = leave(edits);
  assert.deepEqual(changed.fields, { body: DRAFT.words });
  const before = { title: "Mine", doneWhen: "It works", body: "Later words" };
  assert.deepEqual(leave(() => {}, before).fields, before);
  assert.deepEqual(leave((world) => { click(world, world.document.querySelector("[data-nt-put-back]")); edits(world); }, before).fields, before);
  assert.deepEqual(leave((world) => typed(world, words(world), "Asked anew"), before).fields, { ...before, body: "Asked anew" }, "the newest words in their own box");
  // Back at the draft it is as they left it.
  const back = open(done, AT, { sessionStorage: changed.tab });
  assert.deepEqual([field(back, "title").value, field(back, "body").value, words(back).value], ["Better", "pi wrote this and I changed it", DRAFT.words]);
  // Asked again from a draft, the next one arrives over the words alone, so it opens by itself.
  const next = open(await draw("running"), AT, { sessionStorage: leave().tab });
  await arrives(next);
  assert.equal(next.location.reloads, 1);
});

test("nothing a person set changes under them as a draft arrives: the start, each option, the automation and the repository, kept shut and then carried into the draft", async () => {
  const running = await draw("running");
  const done = await draw("done");
  const set = {
    start: (world) => { const box = field(world, "start"); box.checked = false; box.dispatchEvent(new Event("input", { bubbles: true })); },
    model: (world) => typed(world, field(world, "model"), "anthropic/claude-haiku-5-5"),
    maxTurns: (world) => typed(world, field(world, "maxTurns"), "15"),
    flow: (world) => typed(world, field(world, "flow"), "other-skill"),
    image: (world) => typed(world, field(world, "image"), "pi-job:5.6.0"),
  };
  const has = (world, name) => (name === "start" ? field(world, name).checked === false : field(world, name).value !== "");
  for (const [name, change] of Object.entries(set)) {
    const tab = fakeStorage();
    const world = open(running, AT, { sessionStorage: tab });
    change(world);
    await arrives(world);
    const use = world.document.querySelector("[data-nt-use]");
    assert.deepEqual([world.location.reloads, has(world, name), use !== null], [0, true, true], name);
    click(world, use);
    // An option is for the automation it was set on, and the start for none: nobody picked one, and no address says so.
    assert.equal(use.getAttribute("href"), name === "start" ? AT : `${AT}&options=2`, name);
    assert.ok(has(open(done, use.getAttribute("href"), { sessionStorage: tab }), name), `${name} is set in the draft's form`);
    // The draft opened where no automation is picked yet has no field for it: it waits for the one that is.
    const none = open(await draw("none-fits"), AT, { sessionStorage: tab });
    typed(none, field(none, "title"), "T");
    assert.equal(JSON.parse(tab.getItem("pd-new-task")).fields[name], name === "start" ? false : JSON.parse(tab.getItem("pd-new-task")).fields[name]);
    assert.notEqual(JSON.parse(tab.getItem("pd-new-task")).fields[name], undefined, `${name} waits`);
    // And that one gets it.
    const list = none.document.querySelector('[data-new-task-go="automation"]');
    list.value = "1";
    list.dispatchEvent(new Event("change", { bubbles: true }));
    const to = none.location.assigned.at(-1);
    assert.match(to, /&automation=2$/);
    assert.ok(has(open(await drawNewTask({ query: to.split("?")[1], drafted: NONE_FITS }), to, { sessionStorage: tab }), name), `${name} goes to the one the person picks`);
  }
  // The automation, the one the options are for and the repository are the address's, and one that names any is not left by itself.
  for (const at of [`${AT}&automation=2`, `${AT}&options=2`, `${AT}&project=web&repository=github%3Aacme%2Fweb`]) {
    const world = open(running, at);
    await arrives(world);
    assert.equal(world.location.reloads, 0, at);
  }
});

test("no one is told they picked an automation that nobody picked: options set on one keep it beside pi's word, wait where pi found none, and the start alone is for none", async () => {
  const billing = (automation, more = {}) => drawNewTask({ query: `draft=${ID}${more.query ?? ""}`, triggers: NEW_TASK_MANY, drafted: { ...DRAFT, project: "billing", member: "github:acme/billing", state: "drafted", title: "t", body: "", doneWhen: [], ...(automation && { automation }), ...more.drafted } });
  const { data } = await newTaskData({ query: "project=billing", triggers: NEW_TASK_MANY });
  const of = (index) => { const a = data.newTask.automations.find((x) => x.index === index); return { index, digest: a.digest }; };
  const said = (page) => [/name="automation" value="(\d)"/.exec(page)?.[1] ?? null, /(?:You picked this one|Your options are for this one|pi suggested this automation|No automation of billing fits it|The automation pi picked changed since)[^<]*/.exec(page)?.[0], />Create task</.test(page)];
  for (const [what, page, ...is] of [
    ["pi suggests another", billing(of(3), { query: "&options=2" }), "1", "Your options are for this one. pi suggested fix (Trigger 4).", true],
    ["pi suggests that one", billing(of(1), { query: "&options=2" }), "1", "pi suggested this automation.", true],
    ["pi found none", billing(null, { query: "&options=2" }), null, "No automation of billing fits it", false],
    ["the one pi picked is another now", billing({ index: 3, digest: "d".repeat(64) }, { query: "&options=2" }), null, "The automation pi picked changed since", false],
    ["no option, or the start alone", billing(of(3)), "3", "pi suggested this automation.", true],
    ["the person picked it", billing(of(3), { query: "&automation=2" }), "1", "You picked this one. pi suggested fix (Trigger 4).", true],
    ["one that is not offered is none", billing(of(3), { query: "&options=5" }), "3", "pi suggested this automation.", true],
  ]) assert.deepEqual(said(await page), is, what);
  // The line goes with the options it speaks of.
  const world = open(await billing(of(3), { query: "&options=2" }), `${AT}&options=2`);
  const line = world.document.querySelector('p[data-nt-when="own"]');
  assert.equal(line.hidden, true, "there is none yet");
  typed(world, field(world, "maxTurns"), "15");
  assert.equal(line.hidden, false);
  // While pi is at it the form is for that automation too, so a live page that is drawn again keeps the options.
  const at = await drawNewTask({ query: `draft=${ID}&options=4`, triggers: NEW_TASK_MANY, drafted: { ...DRAFT, project: "billing", member: "github:acme/billing", state: "running", startedAt: DRAFT.at } });
  assert.deepEqual([/name="automation" value="(\d)"/.exec(at)[1], /You picked this one|Your options/.test(at.replace(/<template[^]*?<\/template>/g, ""))], ["3", false]);
});

test("that pi's draft is ready is said where the options are too, once, and goes with the draft", async () => {
  const world = open(await draw("running"));
  typed(world, field(world, "maxTurns"), "15");
  const there = () => [...form(world).querySelectorAll("[data-nt-ready-here]")];
  assert.equal(there().length, 0);
  await arrives(world);
  await arrives(world);
  assert.equal(there().length, 1, "once, however often the panel is drawn");
  assert.match(there()[0].textContent, /pi's draft is ready/);
  assert.ok(there()[0].parentNode === form(world).querySelector("[data-nt-sets]").parentNode, "in the card of the options, above them");
  const use = there()[0].querySelector("[data-nt-use]");
  click(world, use);
  assert.equal(use.getAttribute("href"), `${AT}&options=2`);
  typed(world, field(world, "maxTurns"), "");
  click(world, use);
  assert.equal(use.getAttribute("href"), AT, "as it is set when it is pressed");
  await world.streams[0].emit("panel", { id: "p-wntc-drafts", html: panelOf(await draw("gone")) });
  assert.equal(there().length, 0);
});

test("a list picked while pi is at it keeps the draft named, with its tile and its Stop, whatever list it is", async () => {
  const at = (go, value, page, url = AT) => {
    const world = open(page, url);
    const list = world.document.querySelector(`[data-new-task-go="${go}"]`);
    list.value = value;
    list.dispatchEvent(new Event("change", { bubbles: true }));
    return world.location.assigned.at(-1);
  };
  const page = await drawNewTask({ query: `draft=${ID}`, triggers: NEW_TASK_MANY, drafted: { ...DRAFT, project: "billing", member: "github:acme/billing", state: "running", startedAt: DRAFT.at } });
  assert.equal(at("automation", "3", page), `/tasks/new?draft=${ID}&project=billing&repository=github%3Aacme%2Fbilling&automation=4`);
  assert.equal(at("project", "web", page), `/tasks/new?draft=${ID}&project=web`);
  assert.match(at("repository", "gitlab:acme/billing-ui", page), new RegExp(`^/tasks/new\\?draft=${ID}&project=billing&repository=gitlab`));
  assert.equal(at("automation", "", await draw("none-fits")), undefined, "the list's own first line picks nothing");
});

test("a marked phrase is marked while it is in a field, and no more: after a change, a reload and put back", async () => {
  const marked = await draw("marked");
  const tab = fakeStorage();
  const world = open(marked, AT, { sessionStorage: tab });
  const said = (w) => [...w.document.querySelectorAll("[data-nt-mark]")].filter((box) => !box.hidden).map((box) => box.querySelector("[data-nt-marks]").textContent);
  assert.deepEqual(said(world), ["Closes #512", "@mona and @acme/web-team"]);
  typed(world, field(world, "body"), "The button starts two exports, as @acme/web-team asked.");
  assert.deepEqual(said(world), ["@acme/web-team"]);
  assert.deepEqual(said(open(marked, AT, { sessionStorage: tab })), ["@acme/web-team"], "after a reload too");
  typed(world, field(world, "title"), "It\u200b closes  #512");
  assert.deepEqual(said(world), ["Closes #512", "@acme/web-team"], "wherever it stands, and however it is spelled");
});

test("a title is one line in a field that wraps: pasted lines are joined, and Enter asks for the preview", async () => {
  const world = open(await drawNewTask({ query: "project=web" }), "/tasks/new?project=web");
  typed(world, field(world, "title"), "One\n  two\r\nthree");
  assert.equal(field(world, "title").value, "One two three");
});

// ---- on a folder -------------------------------------------------------------------------------------------------------------

const drawOn = (state) => NEW_TASK_DRAW[`task-draft-folder-${state}.operator`]();
const arrivesOn = async (world) => world.streams[0].emit("panel", { id: "p-wntc-drafts", html: panelOf(await drawOn("done")) });
const ticked = (world, name, value = true) => { const box = field(world, name); box.checked = value; box.dispatchEvent(new Event("input", { bubbles: true })); };
const chosen = (world, value) => { const list = field(world, "flow"); list.value = value; list.dispatchEvent(new Event("input", { bubbles: true })); };

test("on a folder the page says what pi reads there before a press, and offers none where no run starts; a press sends the folder by its place", async () => {
  const page = await NEW_TASK_DRAW["task-new-folder.operator"]();
  assert.match(texts(page), /pi reads only these words and the last commit of the folder site, with anthropic\/claude-sonnet-5-5\. pi takes no words that hold a key\./);
  assert.match(page, /Draft it, up to \$0\.05</);
  assert.ok(!/only for a repository on a forge/.test(page));
  for (const state of ["no-repo", "no-commit", "roots", "no-skill"]) assert.ok(!/wn-ask|Draft it/.test(await NEW_TASK_DRAW[`task-new-folder-${state}.operator`]()), state);
  const sent = [];
  const fetch = (url, opts) => { sent.push([String(url), JSON.parse(opts.body)]); return Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve({ ticket: "t".repeat(43), html: '<button type="button" data-confirm>Draft it</button>' }), headers: { get: () => null } }); };
  const world = open(page, "/tasks/new?project=ops", { fetch });
  typed(world, words(world), "Smaller images");
  world.submit(world.document.querySelector("#wn-ask"), world.document.querySelector('button[form="wn-ask"]'));
  await settle();
  assert.deepEqual(sent, [["/api/act/task-draft/preview", { project: "ops", folder: 0, words: "Smaller images" }]]);
});

test("a folder's draft fills its form and stands on the skill pi suggested, where that may still be started; its text is marked for no forge, and where the folder is stands nowhere", async () => {
  const done = await drawOn("done");
  const world = open(done);
  assert.deepEqual([field(world, "title").value, field(world, "flow").value, words(world).value], ["Shrink the images on the home page", "fix", "The images of the home page are far too large."]);
  assert.match(field(world, "body").value, /^img\/hero\.jpg is 4\.2 MB/);
  assert.match(texts(done), /pi suggested this skill\./);
  assert.match(done, /data-action="folder-task-create"[^>]*data-nt-draft=/);
  const said = () => [...world.document.querySelectorAll("[data-nt-skill-is]")].filter((el) => !el.hidden).map((el) => el.textContent);
  assert.deepEqual(said(), ["pi suggested this skill."]);
  chosen(world, "tidy");
  assert.deepEqual(said(), ["You picked this one. pi suggested fix."]);
  chosen(world, "fix");
  assert.deepEqual(said(), ["pi suggested this skill."]);
  // One that does not let itself be started any more, and none that fits: the list stands on neither.
  const gone = await drawOn("held-back");
  assert.match(texts(gone), /pi suggested gone, which does not let itself be started from here any more: pick one\./);
  assert.match(texts(gone), /What looks like a key in the folder site was kept from pi\./);
  assert.ok(!/data-nt-mark/.test(gone), "no forge reads it, so nobody is told and nothing is closed");
  const none = await drawOn("none-fits");
  assert.match(texts(none), /pi found none that fits: pick one\./);
  for (const page of [gone, none]) assert.equal(field(open(page), "flow").value, "");
  assert.equal(field(open(await drawOn("silent")), "flow").value, "fix", "and by its name where no machine answered");
  for (const name of Object.keys(NEW_TASK_DRAW).filter((n) => n.includes("folder"))) assert.ok(!/\/srv\//.test(await NEW_TASK_DRAW[name]()), name);
});

test("where a folder's draft stands: its own machine takes it, each end says why, and it is for the folder the form is on and no other", async () => {
  const says = async (state, re) => assert.match(texts(panelOf(await drawOn(state))), re, state);
  await says("pending", /^Waiting for the machine that has the folder It takes it within 10 minutes, or nothing is spent\./);
  await says("running", /^pi is drafting Up to/);
  await says("failed-repository", /^No last commit to draft from mini1 can read none in the folder site, or starts nothing there. Nothing was bought\./);
  await says("failed-changed", /^Not drafted The folder left the project after you confirmed it/);
  await says("expired", /^No machine took it None that has the folder answered within 10 minutes, so nothing was spent\./);
  const elsewhere = await drawOn("elsewhere");
  assert.match(texts(panelOf(elsewhere)), /^pi is drafting for the folder site-docs Up to/);
  assert.match(elsewhere, /data-action="folder-task-create"[^]*name="folder" value="0"/);
  const left = await drawOn("left");
  assert.ok(!/data-nt-draft=|data-action="task-create"|data-action="folder-task-create"/.test(left), "a folder that left the project is no other folder, nor the project's repository");
  // And a repository's draft, with a folder of its project picked meanwhile.
  const both = [{ id: "web", members: ["github:acme/web", "/srv/site"] }];
  const moved = await drawNewTask({ query: `draft=${ID}&project=web&folder=1`, projects: both, drafted: { ...DRAFT, state: "running", startedAt: DRAFT.at } });
  assert.match(moved, /data-action="folder-task-create"/);
  assert.match(texts(panelOf(moved)), /^pi is drafting for acme\/web Up to/);
});

test("a folder's draft opens by itself over a form nobody touched, and a skill, a tick or an option the person set goes into it", async () => {
  const running = await drawOn("running");
  const done = await drawOn("done");
  const untouched = open(running);
  await arrivesOn(untouched);
  assert.equal(untouched.location.reloads, 1, "the skill the list stands on is nobody's choice");
  for (const [name, change, has] of [
    ["flow", (w) => chosen(w, "fix"), (w) => field(w, "flow").value === "fix"],
    ["uncommitted", (w) => ticked(w, "uncommitted"), (w) => field(w, "uncommitted").checked === true],
    ["maxTurns", (w) => typed(w, field(w, "maxTurns"), "15"), (w) => field(w, "maxTurns").value === "15"],
  ]) {
    const tab = fakeStorage();
    const world = open(running, AT, { sessionStorage: tab });
    change(world);
    await arrivesOn(world);
    assert.equal(world.location.reloads, 0, name);
    const then = open(done.replace('value="fix" selected', 'value="fix"').replace('<option value="tidy">', '<option value="tidy" selected>'), AT, { sessionStorage: tab });
    assert.ok(has(then), `${name} goes along`);
    // To another folder only the words go: the tick was for what stands in this one.
    const list = world.document.querySelector('[data-new-task-go="project"]');
    list.value = "web";
    list.dispatchEvent(new Event("change", { bubbles: true }));
    assert.deepEqual(Object.keys(JSON.parse(tab.getItem("pd-new-task")).fields).filter((f) => ["flow", "uncommitted", "maxTurns"].includes(f)), [], name);
  }
  const tab = fakeStorage();
  const plain = open(running, AT, { sessionStorage: tab });
  typed(plain, field(plain, "title"), "Mine");
  const draft = open(done, AT, { sessionStorage: tab });
  assert.deepEqual([field(draft, "flow").value, field(draft, "uncommitted").checked, field(draft, "title").value], ["fix", false, "Shrink the images on the home page"], "pi's suggestion stands where the person chose none");
});
