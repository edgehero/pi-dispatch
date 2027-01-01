import assert from "node:assert/strict";
import { test } from "node:test";
import { modelIdProblem, providerIdProblem, splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { ADVICE_BAR, COMPARE_AT_LEAST, compareModels } from "../src/model-comparison.mjs";
import { modelsForAgent, modelsViewOf } from "../src/models-view.mjs";
import { PAGES, loadPageData, panelIds, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { MODELS_WORDS } from "../src/console/panels/models.mjs";
import { canarySentence, dayText } from "../src/console/panels/models-change.mjs";
import { MODELS_EDIT_WORDS } from "../src/console/panels/models-edit.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { POOL_A, comparisonWorld } from "./helpers/comparison-fixture.mjs";
import { assertClean } from "./helpers/console-pages-harness.mjs";
import { MODELS_DRAW, MODELS_EDIT_DRAW, MODELS_PANEL_STATES, adviceOf, consoleModelsFixture, drawModels, modelsSnapshot } from "./helpers/models-goldens.mjs";
import { drawPools } from "./helpers/pools-goldens.mjs";
import { runConsoleScript } from "./helpers/script-dom.mjs";

// Issue #1361 (the WorkModels card, and since #1716 the WorkModelsEditCalm card), with #1313: the page that reads and the page that changes.
const AT = Date.UTC(2026, 9, 31, 12);
const text = (markup) => cardText(markup).replace(/&#39;/g, "'").replace(/&quot;/g, "\"").replace(/ +([.,;:)])/g, "$1");
const panel = (doc, id) => { const d = cardDocument(String(doc)); return d.byId.has(id) ? d.within(d.byId.get(id)) : null; };
const said = (doc, id) => text(panel(doc, id));
/** The page over a view the caller holds, with no snapshot beside it. */
const render = async (m, { role = "operator", readOnly = false } = {}) => String((await renderPage("models-all", { session: { name: "test", role }, query: {}, data: { now: AT, models: m }, readOnly })).html);
const formsOf = (markup, action) => [...String(markup).matchAll(new RegExp(`<form class="[^"]*" data-action="${action}"[^]*?</form>`, "g"))].map((x) => x[0]);

test("both pages are a viewer's static read, and each takes only its own parameters", async () => {
  assert.deepEqual(PAGES.models, { path: "/spend/models", auth: "viewer", live: false, title: "Models", nav: null, icon: "spend", section: "spend" });
  assert.deepEqual(PAGES["models-all"], { path: "/spend/models/all", auth: "viewer", live: false, title: "Models in full", nav: null, icon: "spend", section: "spend" });
  assert.deepEqual(PAGES["models-edit"], { path: "/spend/models/edit", auth: "viewer", live: false, title: "Change models", nav: null, icon: "spend", section: "spend" });
  for (const query of ["scope=web", "role=planner", "model=openai%2Fgpt-5", "canary=secret", "limit=1000000", "days=7"]) assert.ok(parsePageQuery("models", query).refusal, query);
  assert.deepEqual(parsePageQuery("models", new URLSearchParams("days=90")).query.days, "90");
  for (const query of ["model=openai%2Fgpt-5", "advice=not-a-digest", "canary=<script>", "try=1", "role=%3Cb%3E", "pool=-1", "pool=x", "days=31", "add=2", "agent=openai", "replace=1", "replace=%3Cb%3E%2Fx"]) assert.ok(parsePageQuery("models-edit", new URLSearchParams(query)).refusal, query);
  const doc = await MODELS_DRAW["models-populated.operator"]();
  assert.match(String(doc), /href="\/spend\/models\/all">.*?Reload/s); assert.doesNotMatch(String(doc), /data-live="models/);
  for (const page of [doc, await MODELS_EDIT_DRAW["models-edit-populated.operator"]()]) {
    const row = /<nav class="wf-views" aria-label="Spend views">[^]*?<\/nav>/.exec(String(page))?.[0] ?? "";
    assert.deepEqual([...row.matchAll(/<a href="([^"?]*)[^"]*"( aria-current="page")?>/g)].map((x) => [x[1], x[2] !== undefined]), [["/spend", false], ["/spend/breakdown", false], ["/spend/budget-split", false], ["/spend/capacity", false], ["/spend/models", true]], "both stand under Spend's views, as their cards draw them");
  }
  const own = (name) => panelIds(name).filter((p) => p !== "p-nav-parked" && p !== "p-headline");
  assert.deepEqual(own("models-all"), ["p-wm2-states", "p-wm2-pools", "p-wlg-pool", "p-wm2-compare", "p-wm2-advice", "p-wm2-roles", "p-wm2-cool", "p-wm2-plans", "p-wm2-use"]);
  assert.deepEqual(own("models-edit"), ["p-wmec-states", "p-wmec-look", "p-wmec-canary", "p-wmec-pools", "p-wmec-roles", "p-wmec-retire", "p-wmec-rest", "p-wmec-role", "p-wmec-weights", "p-wmec-try", "p-wmec-watch", "p-wmec-quota", "p-wmec-agent"]);
});

test("only these pages pay the models' reader; the comparison is asked for where it is drawn, and an agent keeps the safe view", async () => {
  const calls = [], m = consoleModelsFixture(AT);
  const snapshot = { queue: { counts: {} }, waiting: { rows: [{ jobId: "wait-1", why: "model-cooldown" }] } };
  const deps = { now: () => AT, fleet: { snapshot: async (opts) => { calls.push(["snapshot", opts]); return snapshot; } }, modelsView: async (s, { comparisonDays = null } = {}) => { assert.equal(s, snapshot); calls.push(["models", comparisonDays]); return m; } };
  await loadPageData("overview", {}, deps);
  assert.deepEqual(calls.map((c) => c[0]), ["snapshot"]);
  const loads = async (name, query, who = { role: "operator" }) => { calls.length = 0; const data = await loadPageData(name, query, deps, who); return { data, days: calls.filter((c) => c[0] === "models").map((c) => c[1]) }; };
  const first = await loads("models", {});
  assert.deepEqual(calls[0], ["snapshot", { waiting: true }]);
  assert.deepEqual([first.data.models, first.days], [m, [30]]);
  assert.deepEqual((await loads("models", { days: "90" })).days, [90]);
  assert.deepEqual((await loads("models-all", { days: "90" })).days, [90]);
  assert.deepEqual((await loads("models-edit", {})).days, [null], "an edit opened by hand reads no comparison");
  assert.deepEqual((await loads("models-edit", { advice: "a".repeat(64), days: "90" })).days, [90]);
  const agent = await loads("models", {}, { role: "agent" });
  assert.deepEqual(agent.data.models, modelsForAgent(m));
  const doc = String(await drawModels("models-all", { role: "agent" }));
  assert.match(doc, /editor/); assert.match(doc, /claude-opus-5-5/);
  assert.doesNotMatch(doc, /data-action=/);
  assert.match(String(await drawModels("models-edit", { role: "agent" })), /131,900/);
});

test("the actual role resolution keeps scoped users distinct, names each automation, and keeps the fallbacks' order with the one that has no price", async () => {
  const m = modelsViewOf({ now: AT, modelRoles: { default: { planner: { model: "anthropic/claude-sonnet-4-5", fallbackModels: ["openai/gpt-5", "example/unpriced"] }, editor: "openai/gpt-5" }, web: { planner: "openai/gpt-5" } }, projects: [{ id: "web", members: ["/srv/web"] }], resolveFolder: (folder) => folder, entries: [{ run: { model: "role:planner", kind: "local", folder: "/srv/api", flow: "triage" } }, { run: { model: "role:planner", kind: "local", folder: "/srv/web", flow: "triage" } }], deployment: { provider: "anthropic", model: "claude-sonnet-4-5" }, status: (ref) => ({ known: true, priced: ref !== "example/unpriced" }), cooldowns: [], snapshot: { waiting: { rows: [] } } });
  const d = m.roles.find((r) => r.scope === "default" && r.role === "planner"), p = m.roles.find((r) => r.scope === "web" && r.role === "planner");
  assert.deepEqual(d.triggers.map((t) => t.index), [0]); assert.deepEqual(p.triggers.map((t) => t.index), [1]);
  const roles = panel(await render(m), "p-wm2-roles");
  assert.match(text(roles), /planner claude-sonnet-4-5 then gpt-5, unpriced \(no price: skipped\)/);
  assert.match(text(roles), /planner web gpt-5 Row 2/);
  assert.match(roles, /href="\/automation\/triggers\/1"/); assert.match(roles, /href="\/automation\/triggers\/2"/);
});

test("what a role takes next is said where it is not simply its model, by each automation's own fallbacks, with one link a broad automation", async () => {
  const m = consoleModelsFixture(AT), role = m.roles[1];
  assert.match(said(await render(m), "p-wm2-roles"), /editor claude-opus-5-5 then gpt-5 now gpt-5/);
  role.next = { kind: "direct", model: role.model };
  role.triggers = [{ index: 1, number: 2 }, { index: 3, number: 4 }];
  role.fallbackGroups = [{ triggers: [{ index: 1, number: 2 }, { index: 3, number: 4 }], fallbackModels: ["openai/gpt-5"], next: { kind: "candidate", model: "openai/gpt-5" } }];
  m.roles = [role];
  const own = panel(await render(m), "p-wm2-roles");
  assert.match(text(own), /row 2, row 4 then gpt-5, now gpt-5/);
  assert.equal((own.match(/href="\/automation\/triggers\/2"/g) ?? []).length, 1, "one link for the automation");
  for (const [next, words] of [[{ kind: "waiting" }, "none of them has room now, so its jobs wait"], [{ kind: "unknown" }, "what it takes now is not known"]]) { role.fallbackGroups = []; role.next = next; assert.ok(said(await render(m), "p-wm2-roles").includes(words)); }
  assert.ok(said(await render(m), "p-wm2-pools").includes(MODELS_WORDS.look), "and that a start checks more than the page can see");
});

test("a pool says who draws what: its automation's name, each model's plan or key, its share as set and now, what stops it and until when, and its draws", async () => {
  const pools = said(await MODELS_DRAW["models-populated.operator"](), "p-wm2-pools");
  assert.match(pools, /Pools Answer @pi in comments 2 of 4 are left out now; the others keep their shares\. OpenRouter up to \$2\.00 a run, plans up to \$20\.00 at list price\./);
  assert.match(pools, /claude-haiku-4-5 Claude left out you gave it 33% Needs signing in again 14 0 today/);
  assert.match(pools, /gpt-5 ChatGPT left out you gave it 17% Cooling down until 2026-10-08 15:48 UTC 0 0 today/);
  assert.match(pools, /gh-random This run used openai\/gpt-5, chosen randomly after the one before it had no room in its plan or could not start\./);
  assert.match(said(await MODELS_DRAW["models-pool-all-out.operator"](), "p-wm2-pools"), /Every model is left out now/);
  const m = consoleModelsFixture(AT); m.cooldownsUnread = true;
  const unread = said(await render(m), "p-wm2-pools");
  assert.match(unread, /Which are left out now is not known, since the cooldowns could not be read\./);
  assert.doesNotMatch(unread, /No model is left out now/);
  assert.match(unread, /gemini-3\.5-flash-lite Google AI Ultra not known you gave it 17%/, "no share now is drawn over cooldowns nobody read");
});

test("the comparison draws the count behind every share, no winner where a model has too few, and says which groups drew by chance (#1313)", async () => {
  const doc = await MODELS_DRAW["models-populated.operator"](), compared = said(doc, "p-wm2-compare");
  assert.match(compared, /Answer @pi in comments Randomized Each run drew its model by chance/);
  assert.match(compared, /The role editor, skill fix Not randomized The models served different weeks or machines/);
  assert.match(compared, /claude-haiku-4-5 34 94% completed 93% 25 of 27 84% 21 of 25 14% 4 of 28 88% 22 of 25 \$0\.28 \$0\.28/);
  const few = /gpt-5 4 75% completed 3 of 4 too few to compare/;
  assert.match(compared, few); assert.ok(!/gpt-5 4 75% completed \d+%/.test(compared), "no share is drawn on four");
  assert.ok(compared.includes(MODELS_WORDS.counts));
  assert.match(panel(doc, "p-wm2-compare"), /href="\/spend\/models\/all\?days=90"/);
  assert.match(said(await drawModels("models-all", { query: { days: "90" }, change: (m) => { m.comparison = { ...m.comparison, days: 90, groups: [], advice: [] }; } }), "p-wm2-compare"), /Nothing to compare in 90 days/);
});

test("where what runs delivered was not read, no share, no zero and no advice is drawn, and the runs stand", async () => {
  for (const [name, words] of [["models-outcomes-unread.operator", "What runs delivered could not be read"], ["models-outcomes-off.operator", "What runs deliver is not followed here"], ["models-outcomes-not-started.operator", "What runs deliver is not followed yet"]]) {
    const doc = await MODELS_DRAW[name](), compared = said(doc, "p-wm2-compare");
    assert.ok(said(doc, "p-wm2-states").includes(words) || compared.includes(words), name);
    assert.match(compared, /Model Runs Paid a run Turns Time/, name);
    assert.doesNotMatch(compared, /Merged|\d+ of \d+/, name);
    assert.match(said(doc, "p-wm2-advice"), /What the models delivered is not known here, so pi advises nothing\./, name);
    assert.doesNotMatch(panel(doc, "p-wm2-advice"), /Adopt it|Open its weights/, name);
  }
  // Off is each machine's own setting, so the page holds the control (issue #1293), for an operator who may change it.
  const off = formsOf(panel(await MODELS_DRAW["models-outcomes-off.operator"](), "p-wm2-compare"), "host-env-set");
  assert.equal(off.length, 1); assert.match(off[0], /name="key" value="PI_OUTCOMES"/); assert.match(off[0], /name="value"><option value="1">On<\/option>/);
  assert.equal(formsOf(await MODELS_DRAW["models-outcomes-unread.operator"](), "host-env-set").length, 0);
  for (const who of [{ role: "viewer" }, { readOnly: true }]) assert.equal(formsOf(await drawModels("models-all", { ...who, change: (m) => { m.comparison = { ...m.comparison, state: "off", advice: [] }; } }), "host-env-set").length, 0);
  const runs = await MODELS_DRAW["models-runs-unread.operator"]();
  assert.doesNotMatch(said(runs, "p-wm2-compare"), /\d+% completed/);
  assert.match(said(await MODELS_DRAW["models-in-part.operator"](), "p-wm2-compare"), /In part\. Every machine's runs are here since 2026-09-26 15:39 UTC\. What is missing is in no row\./);
});

test("pi's advice states its bar and only opens the editor; the weights can be copied, and a viewer gets no button", async () => {
  const doc = await MODELS_DRAW["models-populated.operator"](), advice = panel(doc, "p-wm2-advice"), words = text(advice);
  assert.match(words, /Draw claude-haiku-4-5 more in Answer @pi in comments\. claude-haiku-4-5 merged 25 of 27 at \$0\.28 paid each; gpt-5 merged 13 of 21 at \$0\.65\. Randomized\. Weight 4 for claude-haiku-4-5 takes it from 33% to 50% of the draws\./);
  assert.match(words, /Use claude-sonnet-4-5 for the role editor\. With the skill fix it merged 23 of 29 at \$0\.38 paid each/);
  for (const n of [`at least ${ADVICE_BAR.decided} pull requests`, `at least ${ADVICE_BAR.cheaperPercent}% lower`, `no more than ${ADVICE_BAR.sharePointsLower} points lower`, `at least ${ADVICE_BAR.sharePointsHigher} points higher`, `from ${COMPARE_AT_LEAST} merged or closed`]) assert.ok(words.includes(n), n);
  assert.ok(words.includes(MODELS_WORDS.advice));
  const [pool, role] = [adviceOf("pool"), adviceOf("role")];
  assert.ok(advice.includes(`href="/spend/models/edit?pool=${pool.index}&amp;days=30&amp;advice=${pool.digest}#p-wmec-weights"`));
  assert.ok(advice.includes(`href="/spend/models/edit?role=editor&amp;scope=default&amp;days=30&amp;advice=${role.digest}#p-wmec-role"`));
  assert.doesNotMatch(advice, /data-action=/, "nothing on it writes");
  assert.match(words, /"weights": \{"anthropic\/claude-haiku-4-5":4,"openai\/gpt-5":1/);
  const viewer = panel(await MODELS_DRAW["models-populated.viewer"](), "p-wm2-advice");
  assert.match(text(viewer), /Use claude-sonnet-4-5 for the role editor/); assert.doesNotMatch(viewer, /spend\/models\/edit/);
});

test("Adopt fills the role's form in with the scope to choose and the comparison's digest; one that moved fills in nothing (#1313)", async () => {
  const a = adviceOf("role"), [form] = formsOf(panel(await MODELS_EDIT_DRAW["models-edit-role-advice.operator"](), "p-wmec-role"), "model-role-edit");
  assert.match(form, /<select[^>]*name="scope"[^>]*><option value="" selected>Choose where/);
  assert.match(form, /name="role" value="editor"/); assert.match(form, /name="model"[^>]*value="anthropic\/claude-sonnet-4-5"/);
  assert.ok(form.includes(`name="comparison" value="${JSON.stringify({ days: 30, digest: a.digest }).replaceAll('"', "&quot;")}" data-type="json"`), form.slice(0, 900));
  assert.doesNotMatch(form, /name="canary"|merged|decided/, "the numbers stay on the page: the worker compares again by the digest");
  const moved = await MODELS_EDIT_DRAW["models-edit-moved.operator"]();
  assert.match(said(moved, "p-wmec-states"), /The comparison moved.*nothing is filled in/);
  assert.doesNotMatch(panel(moved, "p-wmec-role"), /name="comparison"/);
  // The page's own script sends the scope a person chose, and what each list and the digest is.
  const pool = await MODELS_EDIT_DRAW["models-edit-pool-advice.operator"]();
  assert.match(panel(pool, "p-wmec-weights"), /aria-label="Weight of anthropic\/claude-haiku-4-5"[^>]*data-gets-was="2" value="4"/);
  assert.match(panel(pool, "p-wmec-weights"), /aria-label="Weight of openai\/gpt-5"[^>]*data-gets-was="" value=""/);
});

test("a canary's numbers stand on how many runs they are known for, beside links to both sides, and Adopt carries only its identity", async () => {
  const doc = await MODELS_EDIT_DRAW["models-edit-populated.operator"](), canary = said(doc, "p-wmec-try");
  assert.match(canary, /Completed 2 of 2 1 of 2 Paid a run \$0\.19 \$0\.06 Turns 9\.4 11\.2 Tokens 118,400 131,900/);
  assert.match(panel(doc, "p-wmec-try"), /href="\/run\?id=canary-c41f"/); assert.match(panel(doc, "p-wmec-try"), /href="\/run\?id=gh-c41f"/);
  assert.match(panel(doc, "p-wmec-try"), /href="\/spend\/breakdown\?whatif=openai%2Fgpt-5&amp;flow=fix"/);
  assert.match(canary, /Of the last 30 days, and at most 24 runs\. A canary that is not here may still have run\./);
  const part = await MODELS_EDIT_DRAW["models-edit-partial-canary.operator"](), half = said(part, "p-wmec-try");
  assert.ok(half.includes(MODELS_EDIT_WORDS.partial));
  assert.match(half, /Paid a run not known \$0\.06/, "an unknown is never a zero");
  assert.match(half, /replayed gh-c42f, which is no longer on record/);
  assert.ok(!panel(part, "p-wmec-try").includes('href="/run?id=gh-c42f"'), "no link to a run that is gone");
  const adopt = formsOf(await MODELS_EDIT_DRAW["models-edit-canary.operator"](), "model-role-edit")[0];
  assert.match(adopt, /<option value="" selected>Choose where/); assert.match(adopt, /name="role" value="editor"/);
  assert.match(adopt, /name="model"[^>]*value="openai\/gpt-5"/); assert.match(adopt, /name="canary" value="[^"]*digest[^"]*" data-type="json"/);
  assert.doesNotMatch(adopt, /costPerRun|averageTurns|knownCosts|name="candidates"/);
});

test("a first canary needs no earlier one: any role, model and skill on a machine that takes requests, with its dollars to type (#1361)", async () => {
  const doc = await MODELS_EDIT_DRAW["models-edit-empty.operator"]();
  assert.match(said(doc, "p-wmec-try"), /No canary is on record\./);
  const filled = panel(await MODELS_EDIT_DRAW["models-edit-populated.operator"](), "p-wmec-try"), [form] = formsOf(filled, "host-canary");
  for (const name of ["host", "role", "model", "flow", "count", "capUsd"]) assert.match(form, new RegExp(`name="${name}"`), name);
  assert.doesNotMatch(form, /name="capUsd"[^>]*value="[^"]/, "a person says the dollars, none is filled in");
  assert.match(text(filled), /pi-dispatch canary --role/); assert.match(text(filled), /No other job starts anywhere until it is done\./);
  const again = formsOf(await MODELS_EDIT_DRAW["models-edit-try-again.operator"](), "host-canary")[0];
  assert.match(again, /name="model"[^>]*value="openai\/gpt-5"/); assert.match(again, /name="count"[^>]*value="2"/);
  const none = panel(await MODELS_EDIT_DRAW["models-edit-no-machine.operator"](), "p-wmec-try");
  assert.equal(formsOf(none, "host-canary").length, 0, "no machine takes a request, so no button"); assert.match(text(none), /pi-dispatch canary/);
});

test("the checks' form sends every field as it stands, an emptied one as empty, and a file that does not load is never written over", async () => {
  const [form] = formsOf(await MODELS_EDIT_DRAW["models-edit-populated.operator"](), "model-checks-save");
  assert.match(form, /name="seen" value="c{64}"/);
  for (const name of ["proxyUrl", "noticeDays", "replacements", "routes"]) assert.match(form, new RegExp(`name="${name}"[^>]*data-sends-empty`), name);
  for (const [name, words] of [["models-edit-checks-invalid.operator", /model-proposals\.json does not load/], ["models-edit-checks-unread.operator", /could not be read/]]) {
    const doc = await MODELS_EDIT_DRAW[name]();
    assert.match(said(doc, "p-wmec-watch"), words); assert.equal(formsOf(doc, "model-checks-save").length, 0, name);
  }
});

test("viewers, agents and a read-only operator see every panel's facts and no edit, address or command", async () => {
  const op = String(await MODELS_EDIT_DRAW["models-edit-populated.operator"]());
  for (const action of ["model-role-edit", "trigger-environment-edit", "model-pool-check", "host-canary", "model-checks-save"]) assert.ok(op.includes(`data-action="${action}"`), action);
  assert.match(op, /127\.0\.0\.1:3128/, "the operator's own form holds the proxy");
  for (const over of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) {
    const where = JSON.stringify(over);
    const [models, edit] = [String(await drawModels("models-all", over)), String(await drawModels("models-edit", over))];
    for (const fact of ["Who does what", "Cooling down", "$32.46 of $80.00", "Compared by what they delivered"]) assert.ok(text(models).includes(fact), `${where} ${fact}`);
    for (const fact of ["In numbers", "131,900", "Model lifecycle checks", "Project override"]) assert.ok(text(edit).includes(fact), `${where} ${fact}`);
    for (const doc of [models, edit]) assert.doesNotMatch(doc, /data-action="(?:model|host-canary|trigger-env|cooldown)|pi-dispatch canary/, where);
    assert.doesNotMatch(models, /Change its weights|Change a role</, where);
    if (over.role) assert.doesNotMatch(edit, /127\.0\.0\.1:3128/, `${where}: the proxy's address is an operator's`);
  }
});

test("cooldowns end at an instant, waits name every model tried and when it frees, and each cooldown can be cleared here (#1337)", async () => {
  const cool = panel(await MODELS_DRAW["models-populated.operator"](), "p-wm2-cool"), words = text(cool);
  assert.match(cool, /<time datetime="2026-10-08T15:52:08\.000Z" data-time="exact">2026-10-08 15:52 UTC<\/time>/, "whole, in the reader's zone once the script runs (#1325)");
  assert.match(words, /gh-77c1 No reviewed model is available; a model is cooling down\.[^]*Its models in order: anthropic\/claude-opus-5-5 cooling down until 2026-10-08 15:52 UTC; openai\/gpt-5 cooling down until 2026-10-08 15:48 UTC\. The first frees up at 2026-10-08 15:48 UTC/);
  assert.match(words, /gh-80e1 No reviewed model is available; a model's dollar window is full\./);
  assert.doesNotMatch(words, /gh-90aa/, "a job that waits on something else is not here");
  assert.match(words, /This run used fallback openai\/gpt-5 for role editor because the primary model was cooling down\./);
  assert.deepEqual(formsOf(cool, "cooldown-clear").map((f) => /name="model" value="([^"]+)"/.exec(f)[1]), ["anthropic/claude-opus-5-5", "openai/gpt-5"]);
  assert.doesNotMatch(cool, /href="\/spend\/models#/, "no way back to where one already is");
  const down = await MODELS_DRAW["models-no-snapshot.viewer"]();
  assert.ok(said(down, "p-wm2-cool").includes(MODELS_WORDS.waitingUnread)); assert.ok(said(down, "p-wm2-cool").includes(MODELS_WORDS.cooldownsUnread));
  assert.doesNotMatch(said(down, "p-wm2-cool"), /No job waits|No model cools down/);
});

test("every model state has its own badge and word, an unread price is not a refusal, and a full window is no promise", async () => {
  const m = consoleModelsFixture(AT);
  const expected = [["cooling-down", "Cooling down", "clock", "attention"], ["window-full", "Its cap is used up", "spend", "attention"], ["policy-refused", "Refused by its automation", "refused", "attention"], ["unknown", "Not known", "info", "idle"], ["available", "Ready", "done", "ok"], ["unpriced", "No price", "attention", "attention"]];
  m.models = expected.map(([state], index) => ({ ref: `example/model-${index}`, provider: "example", known: true, priced: state !== "unpriced", state, windows: [] }));
  const d = cardDocument(await render(m)), badges = d.descendants(d.byId.get("p-wm2-use")).filter((n) => n.classes.includes("badge"));
  assert.equal(badges.length, expected.length);
  for (const [index, [, word, icon, tone]] of expected.entries()) {
    const badge = badges[index], markup = d.within(badge);
    assert.ok(badge.classes.includes(`tone-${tone}`), word); assert.equal(cardText(markup), word); assert.ok(markup.includes(`<use href="#i-${icon}">`), word);
  }
  m.models = [{ ref: "openai/gpt-5", provider: "openai", known: null, priced: null, state: "unknown", windows: [] }];
  const use = panel(await render(m), "p-wm2-use");
  assert.match(text(use), /Not known/); assert.doesNotMatch(text(use), /No price|skipped|Ready/); assert.doesNotMatch(use, /tone-ok/);
  assert.match(text(use), /A model with no cap of its own still has the deployment's and its project's\./);
});

test("empty and unread differ, every state is a clean page, and what needs a look leads in words", async () => {
  for (const name of MODELS_PANEL_STATES) assertClean(name, String(await (MODELS_DRAW[name] ?? MODELS_EDIT_DRAW[name])()));
  const empty = text(String(await MODELS_DRAW["models-empty.viewer"]())), unread = text(String(await MODELS_DRAW["models-unreadable.viewer"]()));
  for (const none of ["No role is set", "No automation draws its model from a pool.", "No model cools down.", "No plan is signed in"]) { assert.ok(empty.includes(none), none); assert.ok(!unread.includes(none), none); }
  assert.match(unread, /The triggers file does not load, so the models are not known\./);
  assert.match(text(String(await MODELS_EDIT_DRAW["models-edit-unreadable.operator"]())), /does not load, so the models are not known\./);
  assert.doesNotMatch(String(await MODELS_EDIT_DRAW["models-edit-unreadable.operator"]()), /data-action="(?:model|host-canary)/);
  const clash = await MODELS_DRAW["models-conflicts.operator"]();
  for (const words of ["An automation and its role disagree", "A capped run on a provider without prices", "The model list does not load"]) assert.ok(said(clash, "p-wm2-states").includes(words), words);
  assert.match(panel(clash, "p-wm2-states"), /href="\/automation\/triggers\/2"/);
});

test("a hostile name, sentence or model is words, and the longest names keep their pages whole", async () => {
  const m = consoleModelsFixture(AT); m.proposals[0].label = '<img src=x onerror="alert(1)">'; m.randomPools[0].candidates[0].stoppedBy = "<b>stop</b>";
  const evil = String((await renderPage("models-edit", { session: { name: "ops", role: "operator" }, query: {}, data: { now: AT, models: m, snapshot: { ...modelsSnapshot(), triggers: { count: 1, triggers: [{ index: 2, name: "<script>1</script>" }] } } } })).html);
  assert.ok(evil.includes("&lt;img")); assert.ok(evil.includes("&lt;script&gt;1")); assert.ok(!evil.includes("<img src=x") && !evil.includes("<script>1") && !evil.includes("<b>stop"));
  const long = String(await MODELS_EDIT_DRAW["models-edit-long-names.operator"]()) + String(await MODELS_DRAW["models-long-names.operator"]());
  for (const ref of [`${"p".repeat(64)}/${"m".repeat(64)}`, `${"f".repeat(64)}/${"n".repeat(64)}`]) {
    const parsed = splitModelEntry(ref); assert.ok(parsed); assert.equal(parsed.provider.length, 64); assert.equal(parsed.model.length, 64);
    assert.equal(providerIdProblem(parsed.provider), null); assert.equal(modelIdProblem(parsed.model), null); assert.ok(long.includes(ref));
  }
  assert.ok(long.includes(`name="role" value="${"a".repeat(32)}"`));
});

test("an agent's conflicts keep their refusal and the warning that a folder's project is not known", async () => {
  for (const [reason, sentence] of [["model-role-unknown", "names a role"], ["model-role-provider-conflict", "disagree"], ["model-roles-invalid", "do not add up"]]) {
    const m = consoleModelsFixture(AT); m.banners = [{ kind: "role-conflict", reason, index: 0, projectUnknown: true }]; m.roles[0].triggers[0].projectUnknown = true;
    const doc = await render(modelsForAgent(m), { role: "agent" });
    assert.ok(said(doc, "p-wm2-states").includes(sentence), `${reason}: ${said(doc, "p-wm2-states")}`);
    for (const id of ["p-wm2-states", "p-wm2-roles"]) assert.ok(said(doc, id).includes(MODELS_WORDS.possibleProject), `${reason} ${id}`);
  }
});

test("a conflict that is not about a role says its own cause and what to change, once (issue #1361)", async () => {
  const { modelsViewOf: viewOf } = await import("../src/models-view.mjs");
  const pool = ["anthropic/claude-haiku-4-5", "openai/gpt-5"];
  // A pool with no list of allowed models, as the reader finds it.
  const { banners } = viewOf({ now: AT, entries: [{ on: { type: "label", any: ["triage"] }, run: { kind: "github", flow: "triage", modelSelection: { strategy: "random", candidates: pool } } }], deployment: { provider: "anthropic", model: "claude-opus-5-5" }, status: () => ({ known: true, priced: true }) });
  assert.deepEqual(banners.map((b) => b.reason), ["model-selection-policy-changed"]);
  const at = (rows, agent = false) => { const m = consoleModelsFixture(AT); m.banners = rows; return render(agent ? modelsForAgent(m) : m, { role: agent ? "agent" : "operator" }).then((doc) => said(doc, "p-wm2-states")); };
  for (const agent of [false, true]) {
    const words = await at(banners, agent);
    assert.match(words, /A pool's models are not all allowed/); assert.match(words, /Add them to the automation's allowed models, or take them out of the pool\. Its runs are refused until then\./);
    assert.doesNotMatch(words, /role disagree|PI_/);
    assert.equal(words.split("runs are refused").length, 2, "said once");
  }
  // A check of a newer worker, with a reason this page has no words for: the check's own.
  const other = [{ kind: "role-conflict", reason: "something-new", index: 0, label: "its model has a new fault", fix: "change its model" }];
  assert.match(await at(other), /An automation's models do not resolve.*Its model has a new fault\. Change its model\. Its runs are refused until then\./s);
  assert.match(await at(other, true), /do not resolve.*Its model rules do not add up/s);
  const known = await at([{ kind: "role-conflict", reason: "model-role-unknown", index: 0 }]);
  assert.match(known, /An automation and its role disagree/); assert.equal(known.split("runs are refused").length, 2);
});

test("an agent reads the same advice as the operator: whose draws change (issue #1361)", async () => {
  const m = consoleModelsFixture(AT);
  // A pool that weighs the beaten model above one: its weight goes down, and no other goes up.
  const weights = { "openai/gpt-5": 4 };
  m.randomPools[0].weights = weights;
  m.comparison = compareModels({ ...comparisonWorld(AT, { weights }), now: AT });
  const title = (doc) => /<b>(Draw [^<]*(?:<[^>]*>[^<]*)*?)<\/b>/.exec(String(doc))?.[1].replace(/<[^>]+>/g, "");
  const [operator, agent] = [await render(m), await render(modelsForAgent(m), { role: "agent" })].map(title);
  const [mine, theirs] = [operator, agent].map((words) => words.split(" in ")[0]);
  assert.deepEqual([mine, theirs], ["Draw gpt-5 less", "Draw gpt-5 less"]);
});

test("what one merged pull request cost is not certain where a run on them was not followed, and pi says so instead of advising", async () => {
  const m = consoleModelsFixture(AT);
  m.comparison = { ...m.comparison, advice: [], costsUncertain: true };
  for (const view of [m, modelsForAgent(m)]) assert.match(said(await render(view, { role: view === m ? "operator" : "agent" }), "p-wm2-advice"), /not known for certain.*pi advises nothing/);
});

test("a mean a run may be missing from is said to be in part beside it, for each reader (#1313)", async () => {
  for (const role of ["operator", "agent"]) {
    const doubt = cardText(panel(await drawModels("models-all", { role, change: (m) => { for (const g of m.comparison.groups) for (const r of g.rows) if (r.ref === POOL_A && r.pulls) r.pulls.costInDoubt = 3; } }), "p-wm2-compare"));
    assert.match(doubt, /\$0\.28\s*in part/, role); assert.doesNotMatch(cardText(panel(await drawModels("models-all", { role }), "p-wm2-compare")), /\$0\.28\s*in part/);
  }
});

test("every anchor of the old Models page opens what took its part: on the new page, on Models in full or on Change (#1683)", async () => {
  const { OLD_PAGE_ANCHORS } = await import("../src/console/addresses.mjs");
  const full = "/spend/models/all", kept = ["p-wm2-states", "p-wm2-pools", "p-wlg-pool", "p-wm2-compare", "p-wm2-advice", "p-wm2-roles", "p-wm2-cool", "p-wm2-plans", "p-wm2-use"];
  const old = { ...Object.fromEntries(kept.map((id) => [id, `${full}#${id}`])), "p-model-problems": `${full}#p-wm2-states`, "p-roles": "#p-wpls-roles", "p-model-pools": "#p-wpls-pools", "p-cooldowns": `${full}#p-wm2-cool`, "p-models": `${full}#p-wm2-use`, "p-subscription-quota": "/spend/models/edit#p-wmec-quota", "p-proposals": "/spend/models/edit#p-wmec-try" };
  assert.deepEqual({ ...OLD_PAGE_ANCHORS["/spend/models"] }, old);
  const models = String(await drawPools("models")), all = String(await MODELS_DRAW["models-populated.operator"]()), edit = String(await MODELS_EDIT_DRAW["models-edit-populated.operator"]());
  for (const [id, to] of Object.entries(old)) {
    assert.ok((to.startsWith("#") ? models : to.startsWith(full) ? all : edit).includes(`id="${to.split("#")[1]}" data-panel`), `${to} is drawn`);
    const w = runConsoleScript(CONSOLE_SCRIPT, models, { url: `/spend/models#${id}` });
    const went = w.location.replaced[0] ?? w.history.states.at(-1);
    assert.equal(went, to.startsWith("#") ? `/spend/models${to}` : to, id);
  }
});

test("pi's step of a pool's weights is filled in and sent as it stands, one box moved, and taking it back sends no pool", async () => {
  const page = async () => runConsoleScript(CONSOLE_SCRIPT, String(await MODELS_EDIT_DRAW["models-edit-pool-advice.operator"]()));
  const formIn = (w) => [...w.document.querySelectorAll('form[data-action="trigger-environment-edit"]')].find((f) => f.querySelector("[data-gets-weight-for]"));
  const { weights } = adviceOf("pool");
  const boxes = (form) => [...form.querySelectorAll("[data-gets-weight-for]")];
  const w = await page();
  const moved = boxes(formIn(w)).filter((box) => box.value !== box.getAttribute("data-gets-was"));
  assert.deepEqual(moved.map((box) => [box.getAttribute("data-gets-weight-for"), Number(box.value)]), [["anthropic/claude-haiku-4-5", weights["anthropic/claude-haiku-4-5"]]]);
  w.submit(formIn(w));
  const sent = w.fetch.calls.at(-1).body;
  assert.equal(sent.modelSelection.weights["anthropic/claude-haiku-4-5"], weights["anthropic/claude-haiku-4-5"]);
  assert.equal(sent.modelSelection.candidates.length, 4, "the pool is sent whole");
  const back = await page();
  for (const box of boxes(formIn(back))) box.value = box.getAttribute("data-gets-was");
  const before = back.fetch.calls.length;
  back.submit(formIn(back));
  assert.ok(back.fetch.calls.slice(before).every((c) => c.body?.modelSelection === undefined), "the file's own weights are no change");
});

test("an agent's copy of a weighted pool has each share and no weight, never a weight of 1", async () => {
  const m = consoleModelsFixture(AT);
  const safe = modelsForAgent(m);
  const doc = await render(safe, { role: "agent" });
  assert.match(said(doc, "p-wm2-pools"), /claude-haiku-4-5 [^]*?33%/);
  assert.doesNotMatch(said(doc, "p-wm2-pools"), /25%/, "never the even share of a pool with no weights");
  const edit = String((await renderPage("models-edit", { session: { name: "test", role: "agent" }, query: {}, data: { now: AT, models: safe }, readOnly: false })).html);
  assert.match(said(edit, "p-wmec-weights"), /anthropic\/claude-haiku-4-5[^]*?not known 33%/);
});

test("what doctor asks through is read for an operator alone: a viewer's page is never given the proxy's address", async () => {
  const held = { state: "ready", digest: "a".repeat(64), value: { version: 1, lifecycleProviders: ["openai"], proxyUrl: "http://10.0.0.9:3128" } };
  const deps = { now: () => AT, fleet: { snapshot: async () => ({}) }, modelsView: async () => null, modelChecks: () => held };
  for (const who of [{ role: "viewer" }, { role: "agent" }, {}]) {
    const data = await loadPageData("models-edit", {}, deps, who);
    assert.doesNotMatch(JSON.stringify(data), /10\.0\.0\.9/, JSON.stringify(who));
    assert.equal(data.modelChecks?.state ?? "ready", "ready");
  }
  assert.equal((await loadPageData("models-edit", {}, deps, { role: "operator" })).modelChecks.fields.proxyUrl, "http://10.0.0.9:3128");
});

// ---- issue #1716: what is ready to change, first ---------------------------------------------------------------------------------
const looks = (proposals, over = {}) => drawModels("models-edit", { change: (m) => { const [p] = m.proposals; m.proposals = proposals.map((x) => ({ ...p, ...x })); const [r] = m.roles; for (const { role, model } of m.proposals) if (!m.roles.some((one) => one.role === role)) m.roles.push({ ...r, role, model }); }, ...over });
const FIXED = consoleModelsFixture(AT).proposals[0];

test("the model that retires first stands first, with its day; one without a day names none, and a day that is past says so", async () => {
  const doc = await looks([{ kind: "newer-sibling", candidate: "anthropic/claude-new", retires: undefined }, { role: "late", retires: undefined }, { role: "second", retires: "2027-04-02" }, { role: "first", retires: "2027-03-01" }]);
  const words = said(doc, "p-wmec-look");
  assert.match(words, /^Before 1 March 2027/);
  const at = ["role first", "role second"].map((x) => words.indexOf(x));
  assert.ok(at[0] > 0 && at[0] < at[1], words);
  assert.match(words, /2 more/, "what does not fit has a line");
  assert.match(said(await looks([{ role: "late", retires: undefined }, { role: "first" }]), "p-wmec-look"), /role first uses it.* retires The role late uses it/, "no day is made up, and it stands after one with a day");
  assert.match(said(await looks([{ retires: "2026-09-01" }]), "p-wmec-look"), /^Time to replace .* retired on 1 September/);
  assert.match(said(await looks([{ retires: undefined }]), "p-wmec-look"), /^Time to replace .* retires The role/);
  assert.equal(dayText("2026-11-05", AT), "5 November"); assert.equal(dayText("2027-01-05", AT), "5 January 2027"); assert.equal(dayText("2027-01-05", undefined), "5 January 2027");
});

test("what two machines both say is one line, an old answer is none, and an unread one is not nothing", async () => {
  const lines = async (doc) => (panel(await doc, "p-wmec-look").match(/retires on/g) ?? []).length;
  assert.equal(await lines(looks([{}, { host: "build3", id: "other" }])), 1);
  assert.equal(await lines(looks([{}, { host: "build3", role: "second" }])), 2);
  assert.equal(said(await looks([{ stale: true }]), "p-wmec-look"), "What doctor says One answer of doctor is old, so it is left out here. What it said", "never nothing, which would read as fine");
  assert.match(said(await looks([{}, { stale: true, role: "second" }, { stale: true, role: "third" }]), "p-wmec-look"), /retires on .* 2 answers of doctor are old, so they are left out here/);
  assert.match(said(await drawModels("models-edit", { change: (m) => { m.proposals = []; m.proposalsUnread = true; } }), "p-wmec-look"), /could not be read, so whether a model retires is not known/);
  const both = said(await looks([{ kind: "unavailable" }, { kind: "unavailable", host: "build3" }]), "p-wmec-look");
  assert.match(both, /ask on mini1/); assert.match(both, /ask on build3/);
});

test("Replace it opens the role's own form with the checked model beside it, and saves nothing by itself", async () => {
  const markup = panel(await looks([{}]), "p-wmec-look"), href = /href="(\/spend\/models\/edit\?[^"]*)"/.exec(markup)?.[1].replaceAll("&amp;", "&");
  assert.ok(href, markup);
  const url = new URL(href, "http://console.invalid");
  assert.equal(url.searchParams.get("replace"), FIXED.candidate); assert.equal(url.searchParams.get("role"), FIXED.role); assert.equal(url.hash, "#p-wmec-role");
  assert.doesNotMatch(markup, /<form/);
  const parsed = parsePageQuery("models-edit", url.searchParams); assert.ok(parsed.query, parsed.refusal);
  const [form] = formsOf(await drawModels("models-edit", { query: parsed.query }), "model-role-edit");
  assert.match(form, new RegExp(`name="model"[^>]*value="${FIXED.candidate}"`));
  for (const over of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.doesNotMatch(panel(await looks([{}], over), "p-wmec-look"), /replace=|class="btn/, JSON.stringify(over));
  // The Models page has the same line: its link is one the page takes, with a replacement, with one nobody checked, and with an id that starts with a tilde.
  const front = async (more, roles = (m) => m) => { const page = String(await drawModels("models", { change: (m) => { const [p] = m.proposals; Object.assign(m, { proposals: [{ ...p, ...more }], banners: [], randomPools: [], sharedPools: [] }); roles(m); } })); return [...page.slice(page.indexOf("Needs a look")).split("</section>")[0].matchAll(/href="(\/spend\/models\/edit\?role=[^"]*#p-wmec-role)"/g)].map(([, h]) => new URL(h.replaceAll("&amp;", "&"), "http://console.invalid")); };
  for (const candidate of [FIXED.candidate, undefined, "openrouter/~anthropic/claude-latest"]) {
    const [link] = await front({ candidate }); assert.ok(link, String(candidate));
    assert.equal(link.searchParams.get("replace"), candidate ?? null); assert.equal(parsePageQuery("models-edit", link.searchParams).refusal, undefined, String(candidate));
  }
  assert.ok(parsePageQuery("models-edit", new URLSearchParams({ role: "editor", scope: "default", replace: "1" })).refusal);
  const isRole = (r) => r.role === FIXED.role && r.scope === (FIXED.scope ?? "default");
  for (const left of [(m) => { m.roles = m.roles.map((r) => (isRole(r) ? { ...r, model: "openai/gpt-5.4" } : r)); }, (m) => { m.roles = m.roles.filter((r) => !isRole(r)); }]) {
    assert.deepEqual(await front({}, left), [], "a role that left the model has nothing to replace");
    assert.doesNotMatch(said(await drawModels("models-edit", { change: left }), "p-wmec-look"), /uses it/);
  }
});

test("a model that retires on another machine is said with that machine, also where this console's own file has no such role", async () => {
  const [look, front] = ["p-wmec-look", "Needs a look"], there = { host: "build3" };
  const roleless = (over = {}) => (m) => { const [p] = m.proposals; Object.assign(m, { proposals: [{ ...p, ...there, role: "writer", ...over }], banners: [], randomPools: [], sharedPools: [] }); };
  const models = async (change) => { const page = String(await drawModels("models", { change })); return cardText(page.slice(page.indexOf(front)).split("</section>")[0]); };
  for (const change of [roleless(), (m) => { roleless({ role: FIXED.role })(m); m.roles = m.roles.map((r) => (r.role === FIXED.role ? { ...r, model: "openai/gpt-5.4" } : r)); }]) {
    const page = await drawModels("models-edit", { change });
    assert.match(said(page, look), /The role (writer|editor) used it on build3 when doctor last ran there\./);
    assert.doesNotMatch(panel(page, look), /replace=|class="btn/, "its form is of this console's file, where the role is not on that model");
    assert.match(await models(change), /The role (writer|editor) used it on build3 when doctor last ran there\./);
    assert.doesNotMatch(await models(change), /Replace it|Change the role/);
  }
  assert.doesNotMatch(await models(roleless({ host: "mini1" })), /uses it/, "here the change was made since");
  assert.match(said(await looks([{ ...there }]), look), /uses it\. .*Replace it/, "the same role on the same model needs no machine");
  // A role of the same name in another scope is another role.
  assert.doesNotMatch(await models(roleless({ host: "mini1", role: FIXED.role, scope: "elsewhere" })), /uses it/);
  // A reader who is not told which machine is the console's own reads what doctor saw, of that machine too, and gets no button of it.
  for (const own of [undefined, null, ""]) {
    const page = await drawModels("models-edit", { change: roleless({ host: "mini1" }), data: { snapshot: { ...modelsSnapshot(), doctorSelf: own } } });
    assert.match(said(page, look), /The role writer used it on mini1 when doctor last ran there\./, String(own)); assert.doesNotMatch(panel(page, look), /replace=|class="btn/);
  }
  // The same of a newer model than the one the role is on there.
  assert.match(said(await drawModels("models-edit", { change: roleless({ kind: "newer-sibling", candidate: "anthropic/claude-new" }) }), look), /The role writer used the older one on build3 when doctor last ran there\./);
  // Each machine whose file still has the role on it is a line of its own.
  const three = said(await drawModels("models-edit", { change: (m) => { roleless()(m); const [p] = m.proposals; m.proposals = ["build3", "build4", "build5"].map((host) => ({ ...p, host })); } }), look);
  assert.match(three, /on build3 when/); assert.match(three, /on build4 when/); assert.match(three, /1 more/);
  // Without a checked replacement the button does not promise one.
  assert.match(await models(roleless({ role: FIXED.role, candidate: undefined })), /Change the role/); assert.doesNotMatch(await models(roleless({ role: FIXED.role, candidate: undefined })), /Replace it/);
});

test("a retirement behind the last line of Models is led to on the page that names it", async () => {
  const page = async (n, banners) => { const got = String(await drawModels("models", { change: (m) => { const [p] = m.proposals, [r] = m.roles; Object.assign(m, { proposals: Array.from({ length: n }, (_, i) => ({ ...p, role: `r${i}` })), roles: Array.from({ length: n }, (_, i) => ({ ...r, role: `r${i}`, model: p.model })), banners, randomPools: [], sharedPools: [] }); } })); return got.slice(got.indexOf("Needs a look")).split("</section>")[0]; };
  const only = await page(5, []);
  assert.match(cardText(only), /2 more in Change models ?\./); assert.match(only, /href="\/spend\/models\/edit">Change models/);
  assert.match(cardText(await page(1, Array.from({ length: 3 }, () => ({ kind: "catalog-unavailable" })))), /1 more in Change models ?\./);
  assert.match(cardText(await page(1, Array.from({ length: 4 }, () => ({ kind: "catalog-unavailable" })))), /2 more in Models in full and Change models ?\./);
});

test("a pool in which nothing can run stands first on Change models, and what does not fit has a line", async () => {
  const many = async (unread) => drawModels("models-edit", { change: (m) => {
    const [p] = m.randomPools, free = { ...p, shared: false, candidates: p.candidates.filter((c) => c.stoppedCode === undefined || c.stoppedCode === null).slice(0, 2) }, held = { ...p, shared: false, candidates: p.candidates.slice(0, 2).map((c) => ({ ...c, blocked: "provider cooldown", state: "cooldown", stopped: "cooling down", stoppedCode: "cooldown" })) };
    m.sharedPools = []; m.randomPools = [0, 1, 2].map((index) => ({ ...free, index })).concat({ ...held, index: 5 }); m.cooldownsUnread = unread;
    m.roles = Array.from({ length: 6 }, (_, i) => ({ ...m.roles[0], role: `r${i}` }));
  } });
  const page = await many(false), words = said(page, "p-wmec-pools");
  assert.match(words, /^Pools Deliver 0 of 2 can run now/); assert.match(words, /1 more$/);
  assert.match(said(page, "p-wmec-roles"), / 3 more /);
  const empty = said(await drawModels("models-edit", { change: (m) => { const [p] = m.randomPools; m.sharedPools = []; m.randomPools = [{ ...p, shared: false, index: 0 }, { ...p, shared: false, index: 5, candidates: [] }]; } }), "p-wmec-pools");
  assert.match(empty, /^Pools Fix api issues /, "one with no models in it is not one in which nothing can run");
  assert.match(said(await many(true), "p-wmec-pools"), /^Pools Fix api issues how many can run now is not known/, "nothing is called stopped that nobody read");
  assert.deepEqual([true, false, undefined].map((cooldownsUnread) => modelsForAgent({ cooldownsUnread }).cooldownsUnread), [true, false, false], "and an agent is told so");
});

test("a canary's sentence says less or more only where every run on both sides says what it paid", () => {
  const side = (over) => ({ runs: 4, completed: 3, costPerRun: 0.5, knownCosts: 4, ...over });
  const s = (a, b) => canarySentence({ sourceStats: side(a), candidateStats: side(b) });
  assert.equal(s({}, { costPerRun: 0.3 }), "It completed as many, for $0.20 less a run.");
  assert.equal(s({}, { completed: 2, costPerRun: 0.8 }), "It completed fewer, for $0.30 more a run.");
  assert.equal(s({}, { completed: 4 }), "It completed more, for the same money.");
  assert.equal(s({ knownCosts: 3 }, { costPerRun: 0.1 }), "It completed as many. What each paid is not known of every run.");
  assert.equal(s({}, { costPerRun: null }), "It completed as many. What each paid is not known of every run.");
  assert.match(s({ runs: 0 }, {}), /nothing to compare/); assert.match(canarySentence({}), /nothing to compare/);
});

test("the two switches of what doctor asks send the whole file with one of them turned, and only where a proxy can carry the question", async () => {
  const held = (over) => ({ state: "ready", digest: "c".repeat(64), value: { version: 1, lifecycleProviders: ["anthropic"], proxyUrl: "http://127.0.0.1:3128", noticeDays: 45, replacements: { [FIXED.model]: FIXED.candidate }, routes: [], ...over } });
  const card = async (over) => panel(await drawModels("models-edit", over), "p-wmec-retire");
  const forms = formsOf(await card({ checks: held() }), "model-checks-save");
  assert.equal(forms.length, 2);
  const values = forms.map((f) => ["anthropic", "openai"].map((n) => new RegExp(`name="${n}" value="(true|false)"`).exec(f)?.[1]));
  assert.deepEqual(values, [["false", "false"], ["true", "true"]], "each turns its own and leaves the other as it is");
  for (const f of forms) { assert.match(f, /name="seen" value="c{64}"/); assert.match(f, /name="noticeDays"[^>]*value="45"/); assert.ok(f.includes(FIXED.candidate), "the replacements go with it"); }
  assert.match(text(await card({ checks: held() })), /45 days before/);
  const bare = await card({ checks: held({ proxyUrl: undefined, lifecycleProviders: [] }) });
  assert.equal(formsOf(bare, "model-checks-save").length, 0, "without a proxy nothing can be asked"); assert.match(bare, /href="#p-wmec-watch"/);
  for (const over of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.equal(formsOf(await card({ checks: held(), ...over }), "model-checks-save").length, 0, JSON.stringify(over));
  assert.match(text(await card({ checks: null })), /could not be read/);
});

const hrefsOf = (markup) => [...markup.matchAll(/class="btn[^"]*" href="([^"]*)"/g)].map(([, href]) => new URL(href.replaceAll("&amp;", "&"), "http://console.invalid"));
test("two things doctor says of one role each open with their own model, and one without a model fills in none", async () => {
  const both = [{ candidate: "anthropic/claude-checked-9" }, { kind: "newer-sibling", candidate: "anthropic/claude-opus-6", retires: undefined }];
  const change = (proposals) => (m) => { const [p] = m.proposals; m.proposals = proposals.map((x) => ({ ...p, ...x })); };
  const filled = async (proposals, url) => { const { query, refusal } = parsePageQuery("models-edit", url.searchParams); assert.ok(query, refusal); return String(await drawModels("models-edit", { change: change(proposals), query })); };
  const [replace, tryFirst] = hrefsOf(panel(await looks(both), "p-wmec-look"));
  const model = (page, action) => /name="model"[^>]*value="([^"]*)"/.exec(formsOf(page, action)[0])?.[1] ?? "";
  assert.equal(replace.hash, "#p-wmec-role"); assert.equal(model(await filled(both, replace), "model-role-edit"), "anthropic/claude-checked-9");
  assert.equal(tryFirst.hash, "#wme-try"); assert.equal(model(await filled(both, tryFirst), "host-canary"), "anthropic/claude-opus-6");
  const none = [{ candidate: undefined }, both[1]], [bare] = hrefsOf(panel(await looks(none), "p-wmec-look"));
  assert.equal(bare.searchParams.has("replace"), false);
  assert.notEqual(model(await filled(none, bare), "model-role-edit"), "anthropic/claude-opus-6", "a newer model is not a replacement somebody checked");
});

test("a model that nobody proposes now fills in no form: an old answer, another project's, or one that is gone", async () => {
  const query = { role: FIXED.role, scope: "default", replace: FIXED.candidate };
  const filled = async (over) => /Filled in from doctor/.test(String(await drawModels("models-edit", { query, change: (m) => { Object.assign(m.proposals[0], over); } })));
  assert.equal(await filled({}), true);
  for (const over of [{ stale: true }, { scope: "web" }, { candidate: "anthropic/other" }, { role: "review" }, { kind: "cheaper-route" }]) assert.equal(await filled(over), false, JSON.stringify(over));
});

test("once a role was moved off the model, nothing on the first screen says that it still uses it", async () => {
  const moved = (over) => drawModels("models-edit", { change: (m) => { const r = m.roles.find((x) => x.role === FIXED.role && x.scope === "default"); Object.assign(r, over); } });
  assert.match(said(await moved({}), "p-wmec-look"), /uses it/);
  assert.equal(said(await moved({ model: "openai/gpt-7" }), "p-wmec-look"), "");
});

test("Change models: how full the plans are is not known where the logins were not read, and none only where they were", async () => {
  const rest = async (change) => cardText(panel(await drawModels("models-edit", { change }), "p-wmec-rest"));
  assert.match(await rest((m) => { m.subscriptionAuth = { ...m.subscriptionAuth, connections: [], unread: true }; }), /How full each plan is ?not known/);
  assert.match(await rest((m) => { m.subscriptionAuth = { ...m.subscriptionAuth, connections: [] }; }), /How full each plan is ?none/);
  assert.match(await rest((m) => { m.subscriptionAuth = null; }), /How full each plan is ?not known/);
  assert.match(await rest(() => {}), /How full each plan is ?\d+, each with its time/);
});
