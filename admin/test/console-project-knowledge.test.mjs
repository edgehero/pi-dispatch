import assert from "node:assert/strict";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { hrefOf } from "../src/console/addresses.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import { loadPageData, parsePageQuery } from "../src/console/pages.mjs";
import { PROJECT_KNOWLEDGE_WORDS as W } from "../src/console/panels/project-knowledge.mjs";
import { sourceRefs } from "../src/knowledge-plans.mjs";
import { SOURCE_WHY_WORDS } from "../src/words.mjs";
import { ANSWERS, drawKnowledge, KEPT, KEPT_LONG, knowledgeSite, LOOKS, MANY, NOTES } from "./helpers/project-knowledge-goldens.mjs";
import { WITH_ASSISTANT, drawProjectPage, livePanels, projectDeps } from "./helpers/project-page-goldens.mjs";

// Issue #1317: a project's Knowledge tab, drawn from what the console's own service makes of a triggers file, the looks and the notes.
const textOf = (markup) => String(markup).replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
const panel = (page, id) => { const at = page.indexOf(`id="${id}"`); assert.ok(at >= 0, id); return page.slice(at, page.indexOf("</section>", at)); };
/** Every answer with its files, under The rest of it. */
const every = (page) => { const at = page.indexOf('id="every-answer"'); assert.ok(at >= 0, "every answer"); return page.slice(at, page.indexOf("</section>", at)); };
const drawn = (page, id) => !page.includes(`<section id="${id}" data-panel></section>`);
const page = async (opts) => { const got = await drawKnowledge(opts); assert.equal(got.status, 200); return got; };
const said = async (id, opts) => textOf(panel((await page(opts)).html, id));
const forms = (html, action) => [...html.matchAll(new RegExp(`<form[^>]*data-action="${action}"[^]*?</form>`, "g"))].map((m) => m[0]);
const PRESSES = /data-action="(?:knowledge-|standing-answer)/;

test("an answer is drawn with its words, its files as they are now, how often it is cited and who adopted it from where", async () => {
  const { html } = await page();
  const rows = every(html).split("<tr>").slice(1).map(textOf);
  // How often each helped stands first, the most used on top, and one that is held back says so.
  assert.match(textOf(panel(html, "p-wkn-know")), /^Which Node|What pi knows and how often it helped/);
  assert.match(textOf(panel(html, "p-wkn-know")), /Where do API changes get documented\? In acme\/api-docs, docs\/changes\.md, held back 0/);
  assert.match(rows.find((r) => r.startsWith("Where do API")), /^Where do API changes get documented\? In acme\/api-docs, docs\/changes\.md\. adopted by ops, .* from run gh-77c1 , about acme\/api, also of docs\. Edit README\.md at 91ce02a changed since, seen 3h ago acme\/api-docs docs\/changes\.md at 5512fe0 the same, read 3h ago 0$/);
  // An answer a person took from an always-on automation's note has no run page to go to.
  const tests = rows.find((r) => r.startsWith("Which command"));
  assert.match(tests, /from the always-on automation triage , about/);
  assert.ok(every(html).includes(`href="${hrefOf("resident", { name: "triage" })}"`));
  assert.doesNotMatch(html, /\/run\?id=resident/);
  // The one that could not be read since says so beside what was read last, in the reason's own words.
  assert.match(rows.find((r) => r.startsWith("Which Node")), new RegExp(`the same, read .*; not read since .*: ${SOURCE_WHY_WORDS.refused}`));
});

test("what could not be read is not known, and no answer is then called the same or fresh", async () => {
  const looks = (await page({ site: { down: ["looks"] } })).html;
  assert.ok(textOf(panel(looks, "p-wkn-know")).includes(W.looksUnread));
  assert.doesNotMatch(textOf(every(looks)), /the same|changed since/);
  assert.match(await said("p-wkn-know", { site: { projects: null } }), /Whose files these are is not known/);
  const notes = (await page({ site: { down: ["notes"] } })).html;
  assert.ok(textOf(panel(notes, "p-wkn-prop")).endsWith(W.proposedUnread) && textOf(panel(notes, "p-wkn-know")).includes("Staging URL"), "a failed read costs its own panel alone");
  const file = (await page({ site: { text: "{" } })).html;
  assert.ok(textOf(panel(file, "p-wkn-know")).includes(W.fileUnread) && textOf(panel(file, "p-wkn-prop")).includes("How are the export tests seeded?"));
  const all = (await page({ knowledge: null, settled: null })).html;
  assert.ok(textOf(panel(all, "p-wkn-know")).includes(W.unread) && textOf(panel(all, "p-wkn-kept")).includes(W.keptUnread));
  assert.doesNotMatch(all, new RegExp(W.none.slice(0, 20)));
  // Never read since a person agreed to it is not "the same".
  assert.match(textOf(every((await page({ site: { looks: [] } })).html)), /not read since it was agreed to, so whether it changed is not known/);
});

test("a file nobody owns, and words nobody sees, hold an answer back and say so; hidden words are changed, never agreed to", async () => {
  const site = { answers: [{ ...ANSWERS[0], sources: [{ repo: "github:acme/old", path: "docs/plan.md", sha: "a".repeat(40) }] }, { ...ANSWERS[2], text: `Its ${"\u200b"}words` }] };
  const { html } = await page({ site });
  assert.match(textOf(every(html)), /it is in acme\/old, which this project does not have, so no worker looks at it/);
  const again = panel(html, "p-wkn-again");
  assert.match(textOf(again), /Its words hold a character nobody sees: change them/);
  const agree = forms(again, "knowledge-reconfirm");
  assert.equal(agree.length, 1);
  assert.ok(agree[0].includes('value="sa-node"'), "the one with hidden words has Change it alone");
});

test("Agree again and the note's presses send what the row holds, and nothing of the page is a person's name", async () => {
  const { html, data } = await page();
  const row = data.knowledge.answers.find((a) => a.id === "sa-docs");
  const agree = forms(panel(html, "p-wkn-again"), "knowledge-reconfirm")[0];
  assert.ok(agree.includes(`name="id" value="sa-docs"`) && agree.includes(`name="seen" value="${row.seen}"`));
  const notes = panel(html, "p-wkn-prop");
  for (const action of ["knowledge-adopt", "knowledge-dismiss"]) assert.ok(forms(notes, action)[0].includes(`name="project" value="api"`) && forms(notes, action)[0].includes(`value="${NOTES[0].id}"`), action);
  assert.match(textOf(notes), /from run gh-a40b , 2h ago \. It rests on scripts\/seed\.ts\. About acme\/api, ends .*from the always-on automation triage , .*A note ends after 30 days; a project keeps 100/);
});

/** What the page's script posts of a form: each named control, the blank ones only where the control says so. */
function bodyOf(form) {
  const out = {};
  for (const m of form.matchAll(/<input([^>]*)>|<textarea([^>]*)>([^]*?)<\/textarea>|<select([^>]*)>([^]*?)<\/select>/g)) {
    const attrs = m[1] ?? m[2] ?? m[4];
    const name = /\bname="([^"]*)"/.exec(attrs)[1];
    const raw = m[1] !== undefined ? /\bvalue="([^"]*)"/.exec(attrs)?.[1] ?? "" : m[2] !== undefined ? m[3].replace(/^\n/, "") : /value="([^"]*)" selected/.exec(m[5])?.[1] ?? "";
    const value = raw.replaceAll("&#39;", "'").replaceAll("&amp;", "&").replaceAll("&quot;", '"');
    if (value === "" && !attrs.includes("data-sends-empty")) continue;
    out[name] = attrs.includes('data-type="list"') ? value.split(/[\s,]+/) : value;
  }
  return out;
}
const preview = (name, body, site) => actionNamed(name).preview(body, { a: { knowledge: knowledgeSite(site) }, session: { name: "robin", role: "operator" } });

test("the form is of what the address opened, filled in, and its preview is the console's own", async () => {
  const note = forms(panel((await page({ query: `&open=note&of=${NOTES[0].id}` })).html, "p-wkn-form"), "knowledge-adopt")[0];
  assert.deepEqual(bodyOf(note), { project: "api", id: NOTES[0].id, title: NOTES[0].title, text: NOTES[0].text, sources: "scripts/seed.ts", reviewAfterDays: "" });
  const adopted = await preview("knowledge-adopt", { ...bodyOf(note), title: "Seeds?" });
  assert.match(adopted.summary.join("\n"), /Seeds\?/);
  // An answer that rests on a file of the project's other repository keeps that file where only its words change.
  const answer = forms(panel((await page({ query: "&open=answer&of=sa-docs" })).html, "p-wkn-form"), "knowledge-reconfirm")[0];
  assert.equal(bodyOf(answer).sources, "README.md\ngithub:acme/api-docs docs/changes.md");
  assert.match(textOf(panel((await page({ query: "&open=answer&of=sa-docs" })).html, "p-wkn-form")), /It is an answer of docs too/);
  const changed = await preview("knowledge-reconfirm", { ...bodyOf(answer), text: "In docs/changes.md." });
  const kept = changed.payload.plan.standingAnswers.find((a) => a.id === "sa-docs");
  assert.deepEqual(kept.sources.map((s) => [s.repo, s.path]), [["github:acme/api", "README.md"], ["github:acme/api-docs", "docs/changes.md"]]);
});

test("Add an answer names one repository or folder, which the action files as the one or the other", async () => {
  const form = forms(panel((await page({ query: "&open=add" })).html, "p-wkn-form"), "standing-answer-add")[0];
  assert.deepEqual(bodyOf(form), { projects: ["api"], title: "", text: "", sources: "", reviewAfterDays: "" });
  assert.match(form, /<option value="" selected>Choose one<\/option><option value="github:acme\/api">/);
  const added = await preview("standing-answer-add", { ...bodyOf(form), title: "Who?", text: "sam", about: "github:acme/api" });
  assert.equal(added.payload.plan.standingAnswers.at(-1).repo, "github:acme/api");
  const folder = await preview("standing-answer-add", { projects: ["billing"], title: "Who?", text: "sam", about: "/srv/billing" });
  assert.equal(folder.payload.plan.standingAnswers.at(-1).folder, "/srv/billing");
  assert.match((await preview("standing-answer-add", { ...bodyOf(form), title: "Who?", text: "sam" })).refusal, /Say what the answer is about/);
});

test("an answer kept for the project opens the form filled in: its repository from its task, a person's to choose without one, its question to be shortened", async () => {
  const settled = { settled: [KEPT_LONG, ...KEPT] };
  const { html } = await page({ settled });
  assert.equal([...panel(html, "p-wkn-kept").matchAll(/open=kept/g)].length, 3);
  assert.match(textOf(panel(html, "p-wkn-kept")), /Open one to make it a standing answer\. Let pi ask one again/);
  const open = async (id) => { const got = panel((await page({ settled, query: `&open=kept&of=${id}` })).html, "p-wkn-form"); return { said: textOf(got), body: bodyOf(forms(got, "standing-answer-add")[0]) }; };
  const long = await open(KEPT_LONG.id);
  assert.equal(long.body.about, "github:acme/api");
  assert.match(long.said, /This one is 183 bytes: shorten it to 160 or fewer/);
  assert.deepEqual([long.body.kept, long.body.runId], [KEPT_LONG.id, undefined], "the form names the kept answer, and the run is the console's to read");
  assert.equal(long.body.title, KEPT_LONG.question, "the whole question stands in the box: nothing is cut for the person");
  assert.equal((await open(KEPT[0].id)).body.about, undefined);
  // Adopted as it is, the list says it stands too and offers it no second time.
  const twice = await said("p-wkn-kept", { site: { answers: [{ id: "sa-key", title: KEPT[1].question, text: KEPT[1].answer, projects: ["api"], repo: "github:acme/api", adoptedAt: "2026-10-01T00:00:00.000Z" }] } });
  assert.match(twice, /per API key, .* a standing answer too May the export/);
});

test("a form of something that is gone says so, and offers no button that would act", async () => {
  for (const [query, words, opts] of [[`&open=note&of=${"f".repeat(24)}`, W.noteGone], ["&open=answer&of=sa-gone", W.answerGone], ["&open=kept&of=gone", W.keptGone], [`&open=note&of=${NOTES[0].id}`, W.proposedUnread, { site: { down: ["notes"] } }]]) {
    const got = panel((await page({ query, ...opts })).html, "p-wkn-form");
    assert.ok(textOf(got).includes(words), query);
    assert.doesNotMatch(got, /<form/);
  }
});

test("a viewer and an agent's token read counts, and the page's data holds no word of an answer, a note, a question or a path", async () => {
  const words = [...ANSWERS.flatMap((a) => [a.title, a.text, ...(a.sources ?? []).map((s) => s.path)]), ...NOTES.flatMap((n) => [n.title, n.text]), ...KEPT.flatMap((k) => [k.question, k.answer])];
  for (const role of ["viewer", "agent"]) {
    const { html, data } = await page({ role });
    const held = JSON.stringify({ k: data.knowledge, p: data.projectKnowledge, s: data.projectSettled });
    for (const word of words) assert.ok(!held.includes(word) && !html.includes(word), `${role}: ${word}`);
    assert.equal(data.knowledge, undefined);
    assert.match(textOf(panel(html, "p-wkn-know")), /4 standing answers\. 2 wait for a person to look at them again\. 2 notes wait for a person to adopt\./);
    assert.doesNotMatch(html, PRESSES);
    for (const id of ["p-wkn-form", "p-wkn-again", "p-wkn-prop"]) assert.ok(!drawn(html, id), `${role} ${id}`);
    assert.equal(drawn(html, "p-wkn-kept"), role === "viewer");
    assert.deepEqual(agentReadProjection(data).projectKnowledge, { state: "read", answers: 4, reconfirm: 2, notes: 2, unreadable: 0 });
  }
  // Unknown is said, never a 0.
  assert.match(await said("p-wkn-know", { role: "viewer", site: { down: ["looks", "notes"] } }), /look at it again is not known\. Whether a note waits is not known/);
  // The chat reads a page for a model: no words, and nothing a person keeps, for an operator either.
  const service = knowledgeSite();
  const chat = await loadPageData("project-knowledge", { id: "api" }, await projectDeps({ knowledge: (ask) => service.read(ask), settled: { settled: KEPT } }), { role: "operator", chat: true });
  assert.deepEqual([chat.knowledge, chat.projectSettled, chat.projectKnowledge.answers], [undefined, undefined, 4]);
});

test("a console that takes no change draws every answer and note, with nothing to press", async () => {
  const { html } = await page({ readOnly: true });
  assert.match(textOf(panel(html, "p-wkn-prop")), /How are the export tests seeded\?/);
  assert.doesNotMatch(html, PRESSES);
  assert.doesNotMatch(html, /open=(?:add|note|answer|kept)/);
});

test("two hundred answers and a hundred notes are all on the page, the ones held back outside the fold", async () => {
  const { html } = await page({ site: { answers: MANY.answers, notes: MANY.notes } });
  const answers = every(html);
  for (const a of MANY.answers) assert.ok(answers.includes(`<b>${a.title}</b>`), a.title);
  const open = answers.slice(0, answers.indexOf("more answers"));
  const held = MANY.answers.filter((a) => a.title && html.includes(`of=${a.id}`) && panel(html, "p-wkn-again").includes(`<span>${a.title}<small>`));
  assert.ok(held.length > 10);
  for (const a of held) assert.ok(open.includes(`<b>${a.title}</b>`), a.title);
  for (const n of MANY.notes) assert.ok(panel(html, "p-wkn-prop").includes(`<span class="kn-q">${n.title}</span>`), n.title);
});

test("what a model wrote is text: escaped, on no address and in no attribute that acts", async () => {
  const evil = '<img src=x onerror=alert(1)> [x](https://evil.example)';
  const { html } = await page({ site: { notes: [{ ...NOTES[0], title: evil, text: evil }] }, query: `&open=note&of=${NOTES[0].id}` });
  assert.ok(!html.includes("<img src=x") && html.includes("&lt;img src=x"));
  assert.doesNotMatch(html, /href="https:\/\/evil/);
});

test("a form's line may name another member of the answer's project, and no other", () => {
  const owned = [{ id: "api", members: ["github:acme/api", "github:Acme/Docs", "/srv/api"] }, { id: "web", members: ["github:acme/web"] }];
  const of = (value) => sourceRefs(value, { about: { repo: "github:acme/api" }, projects: ["api"], owned });
  assert.deepEqual(of("a.md\ngithub:acme/docs guide/b c.md\n/srv/api x.md").sources, [{ repo: "github:acme/api", path: "a.md" }, { repo: "github:Acme/Docs", path: "guide/b c.md" }, { folder: "/srv/api", path: "x.md" }]);
  // Another project's repository is a path of this one, which no such file has: never a read of it.
  assert.equal(of("github:acme/web a.md").sources[0].repo, "github:acme/api");
});

test("the address names the form and what it is of, and nothing else", () => {
  const ok = (q) => parsePageQuery("project-knowledge", q).query;
  const refused = (q) => parsePageQuery("project-knowledge", q).refusal;
  assert.deepEqual(ok("id=api&open=answer&of=sa-1"), { id: "api", open: "answer", of: "sa-1" });
  assert.ok(refused("id=api&open=other") && refused("id=api&open=note") && refused("id=api&of=sa-1") && refused("id=api&open=add&of=sa-1") && refused("id=api&open=note&of=../x") && refused("id=NO"));
  assert.equal(hrefOf("project-knowledge", { id: "api", open: "note", of: "ab" }), "/projects/api/knowledge?open=note&of=ab");
});

test("the Overview's way to what a project knows is this tab, for a viewer too, and Edit then adopt opens its note", async () => {
  const at = async (role) => (await drawProjectPage("project-home", { role, query: "id=api" })).html;
  const operator = await at("operator");
  assert.match(panel(operator, "p-wprc-rest"), /href="\/projects\/api\/knowledge\?open=note&amp;of=n1a2b3c4d5e6f708#p-wkn-form"/);
  for (const html of [operator, await at("viewer")]) assert.match(html, /<a[^>]*href="\/projects\/api\/knowledge"[^>]*>(?:<svg[^]*?<\/svg>)?Knowledge/);
  assert.doesNotMatch(operator, /href="[^"]*answer-rules/);
  assert.ok(LOOKS.length > 0);
});

test("notes this release does not know are said and never read as none, for an operator, a viewer and an agent, here and on the Overview", async () => {
  for (const [notes, unreadable] of [[[], 1], [NOTES, 2]]) for (const role of ["operator", "viewer", "agent"]) {
    const { html } = await drawKnowledge({ role, site: { notes, unreadable } });
    const page = textOf(html);
    assert.match(page, unreadable === 1 ? /1 proposed note is in a form this release does not know, as a newer one may write it\. It counts towards the 100/ : /2 proposed notes are in a form this release does not know, as a newer one may write them\. They count towards the 100/, role);
    assert.ok(!/No note waits|0 a note|No proposed note/.test(page), `${role}: ${notes.length}`);
  }
  // None lost: the sentence that none waits stands again.
  assert.match(textOf((await drawKnowledge({ role: "viewer", site: { notes: [] } })).html), /No note waits for a person to adopt/);
  for (const role of ["operator", "viewer"]) {
    const service = knowledgeSite({ notes: [], unreadable: 1 });
    const { html } = await drawProjectPage("project-home", { role, query: "id=api", knowledge: (ask) => service.read(ask) });
    assert.match(textOf(html), /1 proposed note is in a form this release does not know/, `the Overview, ${role}`);
  }
});

test("beside New view on the Overview pi is asked to propose one, in the Assistant with the project named, and a viewer has neither", async () => {
  const views = async (opts) => panel((await drawProjectPage("project-home", { query: "id=api", ...opts })).html, "p-wprc-rest");
  const operator = await views({ role: "operator" });
  assert.match(textOf(operator), /New view or let pi draw one .*New view Ask pi to propose one/);
  assert.match(operator, /<a class="btn btn--sm btn--ghost" href="\/chat" data-chat-say="Propose a view of the project api: ">Ask pi to propose one<\/a>/);
  for (const opts of [{ role: "viewer" }, { role: "operator", readOnly: true }]) assert.ok(!(await views(opts)).includes("data-chat-say"));
  // With no Assistant switched on there is nothing to take the words, so only New view stands; a live load reads the same.
  const { rows, ...file } = WITH_ASSISTANT;
  for (const residents of [undefined, { ...file, rows: [] }, { ...file, rows: rows.map((r) => ({ ...r, name: "triage", entry: { ...r.entry, console: false } })) }]) {
    const page = await views({ role: "operator", over: { residents } });
    assert.ok(!/data-chat-say|ask pi/.test(page) && /New view/.test(textOf(page)), JSON.stringify(residents?.rows?.length));
  }
  const live = await livePanels("project-home", "id=api", await projectDeps());
  assert.match(live["p-wprc-rest"], /data-chat-say/);
});
