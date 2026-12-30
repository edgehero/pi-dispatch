/** The setup of a test of main after a merge (issue #1581, the WorkAfterMergeCalm card's Set it up): its boxes, its write, and what the preview says. */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { lineOf } from "./helpers/edit-lines.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { createTriggerEnvironmentActions } from "../src/trigger-environment-plans.mjs";
import { fileFormValueDigest, readFileFormEntries } from "../src/file-form-fields.mjs";
import { MAIN_FORM_FIELDS, fixLabelsOf, mainFormValues, mainFromForm } from "../src/main-check-form.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import * as rm from "../src/read-model.mjs";
import { MAIN_FORM_WORDS } from "../src/console/panels/automation-main.mjs";
import { drawNew } from "./helpers/automation-page-goldens.mjs";
import { drawMainAutomation } from "./helpers/main-check-goldens.mjs";

const FIXER = { name: "Fix frontend issues", on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "fix" } };
const CRON = { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/site", flow: "tidy", task: "x" } };
const MAIN = { name: "Does main still work", on: { type: "after_merge", id: "web-works", paths: ["src/**"] }, run: { kind: "github", repository: "acme/web", flow: "smoke", task: "Pay with a saved card.", maxCostUsd: "1.50", packages: false, main: { fix: "pi:frontend" } } };
const BOXES = { ...mainFormValues(), mainId: "api-works", repository: "acme/api", paths: "src/**\npackage.json", flow: "smoke", task: "Start it.", maxCostUsd: "2.00" };
const DOC = { version: 25, triggers: [FIXER, CRON, MAIN] };

function world(triggers = DOC.triggers, { cap } = {}) {
  const dir = tempDir("main-form-");
  const triggersPath = join(dir, "triggers.json");
  nodeFs.writeFileSync(triggersPath, triggersFileText(triggers, { version: 25 }, {}));
  const paths = { triggersPath, settingsFile: join(dir, "settings.json") };
  const ctx = { session: { name: "rob", role: "operator" }, fs: nodeFs, a: { rm, paths, env: cap === undefined ? {} : { PI_MAX_COST_USD: cap }, fileForms: createFileFormActions({ paths }) } };
  const action = actionNamed("main-set");
  const main = () => readFileFormEntries({ triggersPath }).mainTests;
  return { action, main, read: () => JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")), preview: (body) => action.preview(body, ctx), apply: (out) => action.apply(out, ctx), ctx, setCap: (v) => { ctx.a.env = { PI_MAX_COST_USD: v }; } };
}

test("the boxes hold what the file says, and a form sent as it was drawn asks for nothing", () => {
  assert.deepEqual(MAIN_FORM_FIELDS.filter((k) => k !== "entryDigest"), Object.keys(mainFormValues()));
  for (const entry of [MAIN, { ...MAIN, off: true }, { ...MAIN, run: { ...MAIN.run, main: { proof: "skill", hold: true, status: false } } }, { on: MAIN.on, run: { kind: "forgejo", repository: "ops/site", main: { proof: "checks", hold: false, status: true } } }, { ...MAIN, run: { ...MAIN.run, locks: ["staging", { name: "phone" }], maxTurns: "none", secrets: { A: "B" } } }]) {
    assert.deepEqual(mainFromForm(mainFormValues(entry), DOC, entry).entry, entry);
  }
});

test("a new one is the shortest entry that says it, and the worker's loader takes it", () => {
  const { entry } = mainFromForm(BOXES, DOC);
  assert.deepEqual(entry, { on: { type: "after_merge", id: "api-works", paths: ["src/**", "package.json"] }, run: { kind: "github", repository: "acme/api", flow: "smoke", task: "Start it.", maxCostUsd: "2.00" } });
  const checks = mainFromForm({ ...BOXES, proof: "checks", hold: "no", status: "yes", fix: "pi:frontend", name: "api" }, DOC).entry;
  assert.deepEqual(checks, { name: "api", on: entry.on, run: { kind: "github", repository: "acme/api", main: { proof: "checks", hold: false, status: true, fix: "pi:frontend" } } }, "a run's fields go with the run");
  for (const e of [entry, checks]) assert.equal(parseTriggersDocument(triggersFileText([FIXER, e], { version: 25 }, {}), "t").triggers.length, 2);
});

test("an edit keeps every field the form has no box for, in one direction and back", () => {
  const spaced = { ...MAIN, on: { ...MAIN.on, paths: ["docs/my file/**", "src/**"] } };
  assert.deepEqual(mainFromForm({ ...mainFormValues(spaced), status: "yes" }, { triggers: [FIXER, spaced] }, spaced).entry.on.paths, ["docs/my file/**", "src/**"], "a space is a letter of a name, and only a line ends one");
  assert.deepEqual(mainFromForm({ ...mainFormValues(MAIN), paths: " a b/** \r\n\n c.md" }, DOC, MAIN).entry.on.paths, ["a b/**", "c.md"]);
  const checks = mainFromForm({ ...mainFormValues(MAIN), proof: "checks" }, DOC, MAIN).entry;
  assert.deepEqual(checks, { name: MAIN.name, on: MAIN.on, run: { kind: "github", repository: "acme/web", main: { fix: "pi:frontend", proof: "checks" } } });
  const shorter = mainFromForm({ proof: "skill", flow: "other", task: MAIN.run.task }, DOC, MAIN).entry;
  assert.deepEqual(shorter, { ...MAIN, run: { ...MAIN.run, flow: "other" } }, "the Edit tab of one a skill proves sends no limits, and they stay");
  assert.deepEqual(mainFromForm({ ...mainFormValues(MAIN), maxCostUsd: "", fix: "" }, DOC, MAIN).entry.run, { kind: "github", repository: "acme/web", flow: "smoke", task: MAIN.run.task, packages: false });
});

test("each box that does not hold one is said under it", () => {
  const cases = [
    [{ mainId: "no good" }, "mainId"], [{ mainId: "nightly" }, "mainId", /already/], [{ forge: "gitlab" }, "forge", /GitHub or Forgejo/], [{ repository: "acme" }, "repository"], [{ repository: "ACME/web" }, "repository", /tests main of ACME\/web already/],
    [{ paths: " " }, "paths"], [{ paths: Array.from({ length: 33 }, (_, i) => `a${i}`).join("\n") }, "paths"], [{ proof: "luck" }, "proof"], [{ flow: "" }, "flow"], [{ task: "" }, "task"], [{ maxTurns: "ten" }, "maxTurns"], [{ maxCostUsd: "0" }, "maxCostUsd"], [{ maxSubscriptionUsd: "$5" }, "maxSubscriptionUsd"], [{ fix: "pi:gone" }, "fix", /nothing would fix main/],
  ];
  for (const [over, field, words] of cases) { const got = mainFromForm({ ...BOXES, ...over }, DOC); assert.equal(got.field, field, JSON.stringify(over)); if (words) assert.match(got.refusal, words); }
  assert.equal(mainFromForm(mainFormValues(MAIN), { triggers: [{ ...FIXER, off: true }, MAIN] }, MAIN).refusal, undefined, "a label nothing starts on any more is kept where the form did not change it");
  assert.deepEqual([...fixLabelsOf([FIXER, { ...FIXER, off: true, on: { type: "label", any: ["pi:x"] } }], "github").keys()], ["pi:frontend"]);
  assert.equal(fixLabelsOf([FIXER], "forgejo").size, 0);
});

test("setting one up says what starts, what it may cost and what waits, writes one entry, and Undo takes it out again", async () => {
  const w = world([FIXER, CRON], { cap: "8.00" });
  const before = w.read();
  const out = await w.preview({ ...BOXES, fix: "pi:frontend", name: "Does the API still work" });
  const said = out.summary.join("\n");
  assert.match(said, /^Add Does the API still work\nIt is trigger row 3\. After a merge into the default branch of acme\/api that changes src\/\*\* and package\.json, pi runs smoke on the newest commit to test it/);
  assert.match(said, /merges of those files that a merge grant would make wait\. Yours on the forge never do/);
  assert.match(said, /Starts: each group of merges that changes those files starts one paid test, with nobody asking\./);
  assert.match(said, /Starts: each time main fails, one task starts with the label pi:frontend/);
  assert.deepEqual([out.free, out.costNote], [false, "Up to $2.00 a test. Up to $8.00 a round to fix main, 3 rounds at most"]);
  assert.equal(w.action.confirmLabel(out), "Add Does the API still work, up to $2.00 a test");
  assert.deepEqual(w.read(), before, "a preview writes nothing");
  assert.equal((await w.apply(out)).invalid, undefined);
  assert.equal(w.read().triggers.length, 3);
  const { action, body } = w.action.inverse(out);
  assert.equal(action, "main-set");
  const undo = await w.preview(body);
  assert.deepEqual([undo.danger, undo.free], [true, true]);
  assert.equal((await w.apply(undo)).invalid, undefined);
  assert.deepEqual(w.read().triggers, before.triggers);
});

test("a change that starts nothing new is free; a higher limit, a new fix or a skill in place of the checks is not", async () => {
  const w = world(DOC.triggers, { cap: "8.00" });
  const [{ digest }] = w.main();
  const drawn = { ...mainFormValues(MAIN), entryDigest: digest };
  assert.match((await w.preview(drawn)).unchanged, /already says this/);
  const free = async (over) => { const out = await w.preview({ ...drawn, ...over }); assert.equal(out.refusal, undefined, out.refusal); return [out.free, out.costNote ?? null]; };
  for (const over of [{ hold: "no" }, { maxCostUsd: "1.00" }, { fix: "" }, { proof: "checks" }, { paths: "src/a/**" }]) assert.deepEqual(await free(over), [true, null], JSON.stringify(over));
  assert.deepEqual(await free({ maxCostUsd: "3.00" }), [false, "Up to $3.00 a test"]);
  assert.deepEqual(await free({ maxCostUsd: "" }), [false, "Up to $8.00 a test"], "the deployment's");
  assert.match((await w.preview({ ...drawn, hold: "no" })).summary.join("\n"), /Merging: a merge grant merges while main fails/);
  const higher = await w.preview({ ...drawn, maxCostUsd: "" });
  w.setCap("20.00");
  assert.match((await w.apply(higher)).invalid, /higher now than the preview said/);
  assert.equal(w.read().triggers[2].run.maxCostUsd, "1.50");
  const checks = world([FIXER, { ...MAIN, run: { kind: "github", repository: "acme/web", main: { proof: "checks" } } }]);
  const out = await checks.preview({ ...mainFormValues(checks.main()[0].entry), proof: "skill", flow: "smoke", task: "x", entryDigest: checks.main()[0].digest });
  assert.deepEqual([out.free, out.costNote], [false, "No dollar limit on a test: neither this automation nor the deployment has one"]);
  assert.deepEqual((await world([FIXER, { ...MAIN, off: true }]).preview({ ...mainFormValues(MAIN), maxCostUsd: "9.00", entryDigest: fileFormValueDigest({ ...MAIN, off: true }) })).free, true, "one that is off starts nothing");
});

test("whatever a change opens has a line of its own: other files, higher limits, and every field of an entry put back whole", async () => {
  const w = world(DOC.triggers, { cap: "8.00" });
  const [{ digest }] = w.main();
  const drawn = { ...mainFormValues(MAIN), entryDigest: digest };
  const said = async (over) => { const out = await w.preview({ ...drawn, ...over }); assert.equal(out.refusal, undefined, out.refusal); return [out.free, out.summary.join("\n")]; };
  const [free, wider] = await said({ paths: "**" });
  assert.equal(free, false, "more merges start a paid test");
  assert.match(wider, /Starts: each group of merges that changes those files/);
  assert.doesNotMatch(wider, /merges what changes only/, "every file covers the ones before");
  const [same, narrower] = await said({ paths: "src/a/**" });
  assert.equal(same, true);
  assert.match(narrower, /Merging: while main fails, a merge grant merges what changes only src\/\*\*\./);
  assert.equal((await said({ paths: `${drawn.paths}\nsrc/a/**` }))[0], true, "a folder named already");
  const [paid, turns] = await said({ maxTurns: "900", maxSubscriptionUsd: "500" });
  assert.equal(paid, false);
  assert.match(turns, /Spend: one test may use more: turns from the deployment's own limit to 900 and its subscription from the deployment's own limit to \$500\./);
  const limited = world([FIXER, { ...MAIN, run: { ...MAIN.run, maxTurns: 5 } }]);
  const over = async (maxTurns) => { const out = await limited.preview({ ...mainFormValues(limited.main()[0].entry), entryDigest: limited.main()[0].digest, maxTurns }); return [out.free, /turns from 5 to (.+)\./.exec(out.summary.join("\n"))?.[1]]; };
  assert.deepEqual([await over("900"), await over(""), await over("3")], [[false, "900"], [false, "the deployment's own limit"], [true, undefined]]);
  const moved = await w.preview({ id: MAIN.on.id, entry: { ...MAIN, run: { ...MAIN.run, repository: "acme/other" } }, expectedDigest: digest });
  assert.equal(moved.free, false, "of another repository it is another test");
  assert.match(moved.summary.join("\n"), /Starts: each group of merges[\s\S]*Merging: no merge into acme\/web waits for main any more/);
  // What stays as it is opens nothing, whatever it is.
  const held = { ...MAIN, run: { ...MAIN.run, image: "ghcr.io/acme/job:1", worker: "mini1", maxCostUsd: "none" } };
  const kept = world([{ ...FIXER, run: { ...FIXER.run, maxCostUsd: "none" } }, held]);
  const renamed = await kept.preview({ ...mainFormValues(held), entryDigest: kept.main()[0].digest, name: "Another name" });
  assert.equal(renamed.refusal, undefined, renamed.refusal);
  assert.doesNotMatch(renamed.summary.join("\n"), /widens|job image|host that runs/);
  // A round of the fix is held to what the preview said it may cost.
  const fixes = world([{ ...FIXER, run: { ...FIXER.run, maxCostUsd: "none" } }], { cap: "2.00" });
  const added = await fixes.preview({ ...BOXES, proof: "checks", flow: "", task: "", maxCostUsd: "", fix: "pi:frontend" });
  assert.match(added.costNote, /^Up to \$2\.00 a round to fix main/);
  fixes.setCap("90.00");
  assert.match((await fixes.apply(added)).invalid, /round to fix main may cost is higher now/);
  // The checks as the proof start no run, and what only a run has is lost from the file: said, so nobody learns it later.
  assert.match((await said({ proof: "checks" }))[1], /no run starts, so what only a run has leaves the file: run\.flow, run\.task/);
  // An entry sent whole, as an Undo sends it, is judged as the form of each key judges it.
  const entry = { ...MAIN, run: { ...MAIN.run, image: "ghcr.io/acme/job:1", secrets: { NPM_TOKEN: "op://a/b/c" } } };
  const whole = await w.preview({ id: MAIN.on.id, entry, expectedDigest: digest });
  assert.equal(whole.refusal, undefined, whole.refusal);
  assert.match(whole.summary.join("\n"), /The job image: [\s\S]*Credentials: its jobs get NPM_TOKEN\./);
});

test("a page out of date, a value the loader refuses and a person without the role change nothing", async () => {
  const w = world();
  const [{ digest }] = w.main();
  assert.equal((await w.preview({ ...mainFormValues(MAIN), hold: "no", entryDigest: "0".repeat(64) })).status, 409);
  assert.equal((await w.preview({ ...mainFormValues(MAIN), mainId: "gone", entryDigest: digest })).status, 409);
  const odd = await w.preview({ ...BOXES, locks: "a b c d e" });
  assert.equal(odd.field, "locks");
  assert.equal((await w.action.preview(BOXES, { ...w.ctx, session: { name: "v", role: "viewer" } })).status, 403);
  assert.equal(actionNamed("main-set").agent.mode, "person");
});

test("the form stands on New automation and on its Edit tab, for a person who may change it", async () => {
  const form = (page) => { const i = page.indexOf('data-action="main-set"'); return i < 0 ? "" : page.slice(i, page.indexOf("</form>", i)); };
  const fresh = form(await drawNew({ query: "starts=merge" }));
  for (const name of MAIN_FORM_FIELDS.filter((k) => k !== "entryDigest")) assert.match(fresh, new RegExp(`name="${name}"`), name);
  assert.match(fresh, /Fix frontend issues, on the label pi:frontend/);
  const own = await drawMainAutomation("trigger-edit");
  assert.match(form(own), /name="entryDigest" value="[0-9a-f]{64}"/);
  assert.doesNotMatch(form(own), /name="maxCostUsd"/, "its limits have lines of their own there");
  assert.ok(lineOf(own, "paid") !== null);
  assert.equal(lineOf(own, "review"), null);
  const checks = await drawMainAutomation("trigger-edit", { main: "checks" });
  assert.match(form(checks), /name="maxCostUsd"/);
  assert.equal(lineOf(checks, "paid"), null, "nothing runs, so there is no run to limit");
  for (const page of [await drawNew({ query: "starts=merge", readOnly: true }), await drawMainAutomation("trigger-edit", { role: "viewer" })]) assert.ok(form(page) === "" && !page.includes(MAIN_FORM_WORDS.unread), "neither the form nor a word that it could not be read");
});

test("the lines Delete hands back are taken by New automation as they are, and say what they start by themselves", async () => {
  const triggersPath = join(tempDir("main-pasted-"), "triggers.json");
  nodeFs.writeFileSync(triggersPath, triggersFileText([], { triggers: [] }));
  const service = createTriggerEnvironmentActions({ paths: { triggersPath }, env: {}, now: () => 0, readHosts: async () => ({ hosts: [] }), readHostLoads: async () => ({ rows: [] }) });
  const ctx = { surface: "console", role: "operator" };
  const entry = { on: { type: "after_merge", id: "web-works", paths: ["src/**"] }, run: { kind: "github", repository: "acme/web", flow: "smoke", task: "Test the login.", maxCostUsd: "2.00", main: { fix: "pi:fix", status: true } } };
  const out = await service.add.preview({ entry }, ctx);
  assert.equal(out.refusal, undefined, out.refusal);
  const said = out.summary.join("\n");
  assert.match(said, /after a merge into the default branch of acme\/web that changes src\/\*\*/);
  assert.match(said, /Starts: each group of merges that changes those files starts one paid test, with nobody asking\./);
  assert.match(said, /Starts: each time main fails, one task starts with the label pi:fix, with nobody asking/);
  assert.deepEqual(JSON.parse(out.afterText).triggers[0].on, entry.on);
  assert.deepEqual(JSON.parse(out.afterText).triggers[0].run.main, entry.run.main);
  const checks = (await service.add.preview({ entry: { on: entry.on, run: { kind: "github", repository: "acme/web", main: { proof: "checks" } } } }, ctx));
  assert.equal(checks.refusal, undefined, checks.refusal);
  assert.doesNotMatch(checks.summary.join("\n"), /Starts: /);
});

test("an entry put back whole says who pays for its tests, and its form keeps the login and the mark (#1605, #1606)", async () => {
  const chose = { ...MAIN, run: { ...MAIN.run, provider: "openai", model: "gpt-5.2", logins: { openai: "gpt-b" }, planCredit: true } };
  assert.deepEqual(mainFromForm({ ...mainFormValues(chose), status: "yes" }, { triggers: [FIXER, chose] }, chose).entry.run.logins, { openai: "gpt-b" });
  const said = async (from, to) => {
    const w = world([FIXER, from]);
    const got = await w.preview({ id: MAIN.on.id, entry: to, expectedDigest: fileFormValueDigest(from) });
    assert.equal(got.refusal, undefined, got.refusal);
    return got.summary.filter((line) => /Who pays|includes\./.test(line)).map((line) => line.replace(/^.*?(Who pays|Billing)/, "$1"));
  };
  assert.deepEqual(await said(MAIN, chose), ["Who pays: its jobs run on gpt-b for openai.", "Billing: when its login's plan is full, its jobs may use the credit that plan includes."]);
  assert.deepEqual(await said(chose, MAIN), ["Who pays: its jobs run on their project's login, or their machine's default."]);
  // Issue #1778: and what it is held to.
  const one = { ...chose, run: { ...chose.run, onlyLogins: { openai: true } } };
  assert.deepEqual(await said(chose, one), ["Who pays: its jobs are held to the one login it names for openai, and to no other."]);
  assert.deepEqual(await said(one, chose), ["Who pays: its jobs may go on with another login when their plan is full."]);
  const checks = mainFromForm({ ...mainFormValues(chose), proof: "checks" }, { triggers: [FIXER, chose] }, chose).entry;
  assert.deepEqual([checks.run.logins, checks.run.planCredit], [undefined, undefined], "nothing runs, so nothing pays");
});
