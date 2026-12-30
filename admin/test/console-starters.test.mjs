/**
 * Automations > Starters and one starter (issue #1792, the WorkStartersCalm and WorkStarterCalm cards), as each role reads them: the short words of
 * what is shipped, what may be ticked, what stands in the way before a preview refuses it, and what the forms send. The pages come from the
 * console's own load and render over a deployment the real apply wrote (`helpers/starters-goldens.mjs`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { builtinStarters } from "@edgehero/pi-dispatch/starter-format";
import { starterCardOf, starterGalleryView } from "../src/starter-apply.mjs";
import { loadPageData, parsePageQuery } from "../src/console/pages.mjs";
import { STARTER_CARDS, STARTER_KINDS, partStarts } from "../src/console/panels/starter-words.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { OLD_PANEL_ANCHORS } from "../src/console/addresses.mjs";
import { runConsoleScript } from "./helpers/script-dom.mjs";
import { STARTERS_ROOT, snapshotOf, startersPage, startersWorld } from "./helpers/starters-goldens.mjs";

const cut = (page, id) => { const at = page.indexOf(`<section id="${id}"`); assert.ok(at > 0, `${id} is on the page`); return page.slice(at, page.indexOf("</section>", at)); };
const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

test("every starter that is shipped has its line, its kind and a line for each of its parts, and no line is of a part that is gone (#1792)", () => {
  const shipped = builtinStarters().map(starterCardOf);
  assert.deepEqual(Object.keys(STARTER_CARDS).sort(), shipped.map((s) => s.name).sort());
  for (const s of shipped) {
    const card = STARTER_CARDS[s.name];
    assert.ok(STARTER_KINDS.some(([key]) => key === card.kind), `${s.name}: its kind`);
    const parts = [...s.parts.map((p) => p.key), ...(s.residents.length > 0 ? ["page"] : []), ...(s.health ? ["health"] : [])];
    assert.deepEqual(Object.keys(card.parts).sort(), parts.sort(), `${s.name}: a line a part`);
    assert.ok(s.residents.length <= 1, `${s.name}: "page" is one page's line`);
    for (const p of s.parts) assert.doesNotMatch(partStarts(p.on), /On the schedule|rule of its own|undefined/, `${s.name}/${p.key} starts in words`);
    assert.equal(s.where.includes("folder"), card.folder !== null, `${s.name}: what its folder must hold`);
  }
});

test("Starters: what asks for something leads, with its one button; the rest is one line, and a viewer has no button (#1792)", async () => {
  const page = await startersPage("starters"), yours = cut(page, "p-wstc-yours");
  assert.match(text(yours), /Light dev help build3 has another copy of its folder, and 5\.8\.0 is out .*nightly .*Founder weekly .*2 more are up to date/);
  assert.match(yours, /href="\/automation\/starters\/dev-light#p-wsrc-other"/);
  assert.match(yours, /href="\/automation\/starters\/founder-weekly#p-wsrc-up"/);
  assert.match(text(cut(page, "p-wstc-fine")), /Docs that stay true since .*oncall since .*at 4f21a9e/);
  const all = cut(page, "p-wstc-all");
  assert.equal(all.match(/class="nd-i"/g).length, 9);
  assert.ok(text(all).lastIndexOf("at most") < text(all).indexOf("yours"), "those that are yours come last");
  const viewer = await startersPage("starters", { role: "viewer" });
  for (const id of ["p-wstc-ask", "p-wstc-out", "p-wstc-place"]) assert.equal(text(cut(viewer, id).replace(/^<section[^>]*>/, "")), "", `${id} is nothing to a viewer`);
  assert.doesNotMatch(cut(viewer, "p-wstc-yours"), /class="btn/);
});

test("Starters: with none yet Add one leads, by kind; and without the Assistant the page says so (#1792)", async () => {
  const page = await startersPage("starters", { query: "kind=text", none: true, assistant: false });
  assert.equal(text(cut(page, "p-wstc-yours").replace(/^<section[^>]*>/, "")), "");
  assert.equal(cut(page, "p-wstc-all").match(/class="nd-i"/g).length, 4);
  assert.match(text(cut(page, "p-wstc-ask")), /not set up here yet/);
  assert.match(cut(await startersPage("starters"), "p-wstc-ask"), /data-chat-say-field="wstc-say"/);
});

test("Starters: one from outside is asked for its place before it is read, and an address that is no source is refused (#1792)", async () => {
  const at = "folder:/srv/pi/incoming/tiny";
  const place = cut(await startersPage("starters", { query: `from=${encodeURIComponent(at)}` }), "p-wstc-place");
  assert.match(place, /data-action="starter-apply" data-structured="starter"/);
  assert.ok(place.includes(`name="source" value="${at}"`));
  for (const name of ["name", "repo", "forge", "folder", "capUsd"]) assert.ok(place.includes(`name="${name}"`), name);
  assert.match(place, /<option value="acme\/api">/, "a repository of a project here is offered");
  assert.equal(text(cut(await startersPage("starters", { query: `from=${encodeURIComponent(at)}`, readOnly: true }), "p-wstc-place").replace(/^<section[^>]*>/, "")), "");
  for (const bad of ["from=a%20b", `from=${"x".repeat(401)}`, "from=a%0Ab", "kind=everything", "name=docs"]) assert.ok(parsePageQuery("starters", bad).refusal, bad);
  assert.deepEqual({ ...parsePageQuery("starters", "kind=code").query }, { kind: "code" });
});

test("one starter, not added: a tick a part, of the form beside it; one that would be refused is not ticked and says why (#1792)", async () => {
  const page = await startersPage("starter", { query: "name=dev-team" }), parts = cut(page, "p-wsrc-parts");
  const row = (key) => { const at = parts.indexOf(`name="part:${key}"`); assert.ok(at > 0, key); return parts.slice(at, parts.indexOf("</li>", at)); };
  for (const key of ["fix", "comment"]) assert.doesNotMatch(row(key), /^[^>]* checked/, key);
  assert.match(text(`<${row("fix")}`), /pi:fix starts another automation on GitHub already/);
  assert.match(text(`<${row("comment")}`), /one automation answers comments on GitHub already/);
  for (const key of ["review", "tidy", "triage"]) assert.match(row(key), /^[^>]* checked form="wsrc-add" data-enable disabled/, key);
  assert.match(text(`<${row("review")}`), /on GitHub alone/);
  assert.match(cut(page, "p-wsrc-where"), /<form class="act" id="wsrc-add" data-action="starter-apply" data-structured="starter"/);
  assert.match(parts, /name="parts" form="wsrc-add"/);
  const needs = text(cut(page, "p-wsrc-needs"));
  assert.match(needs, /2 of 2 ready .*a forge is connected .*A strong and a cheap model you have them/);
  assert.match(needs, /A folder on mini1 a clone of the repository/);
  // An optional part is offered and not ticked.
  const marketing = cut(await startersPage("starter", { query: "name=marketing" }), "p-wsrc-parts");
  assert.doesNotMatch(marketing.slice(marketing.indexOf('name="part:draft-post"')), /^[^>]* checked/);
  assert.match(text(marketing), /pi drafts the post in a pull request, if you want it/);
});

test("one starter: what could not be read is not said to be missing, and a role without a model is named (#1792)", async () => {
  const world = await startersWorld();
  const as = (here) => async (asked) => ({ ...(await world.starters(asked)), here });
  const needs = async (here) => text(cut(await startersPage("starter", { query: "name=dev-team", starters: as(here) }), "p-wsrc-needs"));
  assert.match(await needs(null), /whether you have them is not known/);
  assert.match(await needs({ host: null, roles: { strong: true, cheap: false, explorer: false }, comments: [], labels: [] }), /none is set for cheap .*A folder on this computer/);
});

test("one starter, as a viewer: what it does and costs, with no tick, no form and no button that changes (#1792)", async () => {
  const page = await startersPage("starter", { query: "name=marketing", role: "viewer" });
  assert.doesNotMatch(cut(page, "p-wsrc-parts"), /<input/);
  assert.match(text(cut(page, "p-wsrc-where")), /\$0\.50 on a typical day A day at most \$3/);
  const main = page.slice(page.indexOf("<main"), page.indexOf("</main>"));
  assert.doesNotMatch(main, /data-action="starter-/);
  const added = await startersPage("starter", { query: "name=dev-light", role: "viewer" });
  assert.doesNotMatch(added.slice(added.indexOf("<main"), added.indexOf("</main>")), /data-action="starter-/);
});

test("one starter, added: its automations with their week lead, then the newer one, and what differs on a machine (#1792)", async () => {
  const page = await startersPage("starter", { query: "name=dev-light" });
  assert.match(text(cut(page, "p-wsrc-mine")), /9 starts, \$12\.40 paid .*14 starts, \$3\.10 paid .*Open its project .*Undo/);
  assert.match(text(cut(page, "p-wsrc-new")), /5\.8\.0 is out The 2 things you changed stay as they are\./);
  assert.match(text(cut(page, "p-wsrc-other")), /Another copy on build3 .*Copy starters\/dev-light from mini1 to build3/);
  const up = cut(page, "p-wsrc-up");
  assert.match(text(up), /may cost \$4\.00 a run, was \$3\.00 .*stays as you changed it, at \$0\.50\. 5\.8\.0 has \$1\.00 .*new, .*goes: 5\.8\.0 has none/);
  assert.match(up, /name="replace:skills\/answer\/SKILL\.md"/);
  assert.match(up, /name="include:review"/);
  assert.doesNotMatch(up, / checked/, "an edit stays, and a new part is added, only where a person ticks it");
  assert.match(cut(await startersPage("starter", { query: "name=dev-light", kind: "upgraded" }), "p-wsrc-back"), /data-action="starter-rollback"[\s\S]*Back to 5\.7\.9/);
});

test("the starters' read says what stands in the triggers file of each, and nothing where the file does not read (#1792)", async () => {
  const world = await startersWorld();
  const view = await world.starters();
  assert.deepEqual(view.here.roles, { strong: true, cheap: true, explorer: false });
  assert.deepEqual(view.here.comments, ["github"], "by its forge, as the planner refuses it");
  assert.ok(view.here.labels.includes("github:pi:fix"));
  const light = view.applied.find((a) => a.name === "dev-light");
  assert.equal(light.holds.rules.length, 3);
  assert.equal(light.holds.project, "dev-light");
  assert.equal(starterGalleryView({ builtins: [], applied: [] }).here, null);
});

test("what is taken and what is offered go by the forge the form begins with (#1792)", async () => {
  const world = await startersWorld(), { snapshot } = snapshotOf(world);
  const page = (members, here) => startersPage("starter", { query: "name=dev-team", starters: async (asked) => ({ ...(await world.starters(asked)), here: { host: null, roles: { strong: true, cheap: true, explorer: true }, ...here } }), fleet: { snapshot: async () => ({ ...snapshot, projects: { projects: [{ id: "web", members }] } }) } });
  const gitlabOnly = await page(["github:acme/web", "gitlab:group/site"], { comments: ["gitlab"], labels: ["gitlab:pi:fix"] });
  for (const key of ["fix", "comment"]) assert.match(gitlabOnly.slice(gitlabOnly.indexOf(`name="part:${key}"`)), /^[^>]* checked/, `${key}: another forge's automation takes nothing here`);
  assert.doesNotMatch(gitlabOnly, /starts another automation|answers comments on/);
  const offered = (html) => [...html.matchAll(/<datalist id="[^"]*-repos">([^]*?)<\/datalist>/g)].flatMap((m) => [...m[1].matchAll(/value="([^"]*)"/g)].map((v) => v[1]));
  assert.deepEqual(offered(gitlabOnly), ["acme/web"], "a repository of another forge would be asked of this one");
  const first = await page(["gitlab:group/site", "github:acme/web"], { comments: ["gitlab"], labels: [] });
  assert.match(text(cut(first, "p-wsrc-parts")), /one automation answers comments on GitLab already/);
  assert.deepEqual(offered(first), ["group/site"]);
});

test("a triggers file, residents or a copy that does not read is said, never taken for empty or for not set up (#1792)", async () => {
  const world = await startersWorld(), { snapshot } = snapshotOf(world), view = await world.starters();
  const unheld = { ...view, applied: view.applied.map((a) => ({ ...a, holds: null })) };
  assert.match(text(cut(await startersPage("starter", { query: "name=dev-light", starters: async () => unheld }), "p-wsrc-mine")), /What its automations did could not be read/);
  for (const residents of [{ state: "file-unreadable", code: "EACCES", rows: [] }, { state: "file-invalid", rows: [] }]) {
    const ask = text(cut(await startersPage("starters", { fleet: { snapshot: async () => ({ ...snapshot, residents }) } }), "p-wstc-ask"));
    assert.match(ask, /could not be read/, residents.state);
    assert.doesNotMatch(ask, /not set up here/);
  }
  assert.match(text(cut(await startersPage("starters", { fleet: { snapshot: async () => null } }), "p-wstc-ask")), /could not be read/, "no snapshot at all");
  assert.match(text(cut(await startersPage("starters", { assistant: false }), "p-wstc-ask")), /It is not set up here yet/, "read, and not there");
});

test("Answer rules offers the models a person may name (#1792)", async () => {
  const data = await loadPageData("answer-rules", {}, { now: () => 0, env: {}, fleet: { snapshot: async () => ({}), parkedCount: async () => 0 }, pricedModels: () => [{ id: "anthropic/claude-haiku-4-5" }] }, { role: "operator", readOnly: false });
  assert.deepEqual(data.modelChoices, [{ id: "anthropic/claude-haiku-4-5" }]);
});

test("an old anchor of a starter lands on what it has now: the newer one, that it is up to date, or its automations (#1792)", async () => {
  const lands = async (name, id, kind = "start") => { const page = await startersPage("starter", { query: `name=${name}`, kind }); const to = runConsoleScript(CONSOLE_SCRIPT, page, { url: `/automation/starters/one?name=${name}#${id}` }).location.hash.slice(1); assert.ok(page.includes(`<section id="${to}"`), `${name}: ${to} is on the page`); assert.doesNotMatch(cut(page, to), /data-panel><$/, `${name}: ${to} says something`); return to; };
  assert.equal(await lands("dev-light", "p-wau-upgrade"), "p-wsrc-up");
  const view = await (await startersWorld()).starters();
  for (const a of view.applied) for (const id of ["p-wau-upgrade", "p-wau-back"]) assert.match(await lands(a.name, id), /^p-wsrc-(up|out|mine|back)$/, `${a.name} ${id}`);
  for (const [id, to] of Object.entries({ "p-wau-upgrade": ["p-wsrc-up", "p-wsrc-out", "p-wsrc-mine"], "p-wau-back": ["p-wsrc-back", "p-wsrc-mine"], "p-wau-applied": ["p-wstc-yours", "p-wstc-all"], "p-wrec-look": ["p-waoc-look", "p-waoc-all"] })) assert.deepEqual(OLD_PANEL_ANCHORS[id], to, id);
});

test("a triggers file that does not read leaves what an applied starter's automations did unknown, in the read itself (#1792)", async () => {
  const world = await startersWorld(), path = `${STARTERS_ROOT}/deploy/triggers.json`, text = world.fs.readFileSync(path, "utf8");
  world.fs.writeFileSync(path, "{ not json");
  try {
    const { applied } = await world.starters();
    assert.ok(applied.length > 0);
    for (const a of applied) assert.equal(a.holds ?? null, null, a.name);
  } finally { world.fs.writeFileSync(path, text); }
});
