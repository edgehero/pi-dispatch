/** A merge grant with classes and with parts that merge together, as a person changes and reads it (issues #1315 and #1319). */
import { TASK_OPEN_REASONS } from "../../worker/src/merge-open.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { createFileFormActions } from "../src/file-forms.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { normalizeTriggerForDisplay } from "../src/read-model.mjs";
import { taskChain } from "../src/task-chain.mjs";
import { editDoes } from "../src/console/panels/automation-edit-calm.mjs";
import { automationStepsLine } from "../src/console/panels/automation-calm.mjs";
import { mergingMay, mergingRest } from "../src/console/panels/merging-calm.mjs";
import { grantPart } from "../src/console/panels/automation-merging.mjs";
import { runMergeGate } from "../src/console/panels/run-live.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { CLASSED, drawAutomation } from "./helpers/automation-page-goldens.mjs";
import { chainTask } from "./helpers/chain-goldens.mjs";
import { drawProjectPage } from "./helpers/project-page-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const GRANT = { mode: { low: "merge", normal: "shadow" }, from: ["label"], paths: ["docs/**", "src/**"], maxFiles: 5, maxLines: 100, review: { flow: "review" }, classes: { low: ["docs/**"], person: ["src/pay/**"] } };
const ENTRY = (grant = GRANT, on = { type: "label", any: ["pi:build"] }) => ({ on, run: { kind: "github", ...(on.type === "cron" && { repository: "acme/web", task: "Tidy." }), flow: "build", mergeGrant: grant } });
const who = { surface: "console", role: "operator" };
const textOf = (markup) => String(markup ?? "").replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
function forms(entry) {
  const triggersPath = join(tempDir("grant-together-"), "triggers.json");
  writeFileSync(triggersPath, triggersFileText([entry], { triggers: [] }));
  const actions = createFileFormActions({ paths: { triggersPath }, env: {}, now: () => NOW });
  const doc = () => JSON.parse(readFileSync(triggersPath, "utf8"));
  const body = (over) => ({ index: 0, pageDigest: triggerEntryDigest(doc().triggers[0]), key: "mergeGrant", ...over });
  return { actions, doc, body, preview: (over) => actions.preview("trigger-run-set", body(over), who) };
}
const viewOf = (entry, role = "operator", over = {}) => ({ role, now: NOW, readOnly: false, query: { index: 0 }, pages: {}, session: { name: "x", role }, data: { triggerGets: { pageDigest: "a".repeat(64) }, triggerDetail: { trigger: { index: 0, ...normalizeTriggerForDisplay(entry) } }, ...over } });

test("one press lets the parts of a change merge together, and one lets each merge by itself again, which is said as what it opens", () => {
  const f = forms(ENTRY());
  const on = f.preview({ together: true });
  assert.match(on.summary.join("\n"), /each part waits until every part is ready, and they merge in their order/);
  assert.doesNotMatch(on.summary.join("\n"), /This widens|\{"mode"/, "waiting for more opens nothing, and no JSON is shown");
  assert.equal(f.actions.apply("trigger-run-set", on, who).ok, true);
  assert.deepEqual(f.doc().triggers[0].run.mergeGrant, { ...GRANT, together: true }, "and nothing else of the grant moves");
  assert.match(f.preview({ together: true }).unchanged, /already merges the parts of a change together/);
  const off = f.preview({ together: false });
  assert.match(off.summary.join("\n"), /This widens what its jobs may do\. Merging: a part of a change across repositories merges without waiting for the others\./);
  assert.equal(f.actions.apply("trigger-run-set", off, who).ok, true);
  assert.deepEqual(f.doc().triggers[0].run.mergeGrant, GRANT);
});

test("the press is of a grant that is there, true or false, and never beside a value; a schedule takes none", () => {
  const f = forms(ENTRY());
  assert.match(f.preview({ together: "yes" }).refusal, /true or false/);
  assert.match(f.preview({ together: true, value: GRANT }).refusal, /never beside its value/);
  assert.match(f.preview({ together: true, key: "image" }).refusal, /of run\.mergeGrant alone/);
  assert.equal(f.preview({ together: true, pageDigest: "0".repeat(64) }).status, 409);
  const none = forms({ on: { type: "label", any: ["pi:x"] }, run: { kind: "github", flow: "fix" } });
  assert.match(none.preview({ together: true }).refusal, /has no merge grant/);
  const cron = forms(ENTRY({ ...GRANT, mode: "shadow", from: ["cron"] }, { type: "cron", id: "tidy", pattern: "0 3 * * *" }));
  assert.match(cron.preview({ together: true }).refusal, /not accepted on a cron trigger/);
});

test("a grant with a mode for each class is edited like any other, its mode as it is; what the classes open is said", () => {
  const f = forms(ENTRY());
  const said = (grant) => { const out = f.preview({ value: grant }); assert.equal(out.refusal, undefined, out.refusal); return out.summary.join("\n"); };
  assert.match(said({ ...GRANT, maxFiles: 8 }), /its grant covers docs\/\*\*, src\/\*\*, at most 8 files and 100 lines\./);
  assert.match(said({ ...GRANT, classes: { ...GRANT.classes, low: ["docs/**", "src/i18n/**"] } }), /a change of src\/i18n\/\*\* alone is low, which asks no second agent\./);
  assert.match(said({ ...GRANT, classes: { low: ["docs/**"] } }), /src\/pay\/\*\* is no longer always a person's\./);
  assert.doesNotMatch(said({ ...GRANT, classes: { low: ["docs/**"], person: ["src/pay/**", "src/auth/**"] } }), /This widens/, "one more that is a person's opens nothing");
  // Its second agent: without it, with another skill, and with more to spend are three things, each in its own words.
  const { review: _review, ...alone } = GRANT;
  assert.match(said(alone), /This widens what its jobs may do\. Merging: no second agent reads a change before it merges\./);
  assert.match(said({ ...GRANT, review: { flow: "glance" } }), /its second agent reads a change with the skill glance and no longer review\./);
  const capped = forms(ENTRY({ ...GRANT, review: { flow: "review", maxCostUsd: "0.30" } })), of = (review, over = {}) => capped.preview({ value: { ...GRANT, ...over, review } }).summary.join("\n");
  assert.match(of({ flow: "review", maxCostUsd: "5.00" }), /its second agent reads a change up to \$5\.00 each, which was \$0\.30\./);
  assert.match(of({ flow: "review" }), /up to this automation's own cap each, which was \$0\.30\./);
  // What only gets narrower opens nothing, so it is not called wider.
  for (const less of [of({ flow: "review", maxCostUsd: "0.20" }), of({ flow: "review", maxCostUsd: "0.30" }, { maxFiles: 2, paths: ["docs/**"] }), said({ ...GRANT, review: { flow: "review", maxCostUsd: "0.30" } })]) assert.doesNotMatch(less, /This widens/);
  assert.match(of({ flow: "review", maxCostUsd: "0.30" }, { maxFiles: 2, paths: ["infra/**"] }), /its grant covers infra\/\*\*, at most 2 files/, "one new path is wider, however few the files");
  // A path that leaves a low class in shadow is normal, which merges by itself here: that is wider, though nothing was added.
  const held = forms(ENTRY({ ...GRANT, mode: { normal: "merge" }, classes: { low: ["docs/**", "src/api/**"] } })), off = (classes) => held.preview({ value: { ...GRANT, mode: { normal: "merge" }, classes } }).summary.join("\n");
  assert.match(off({ low: ["docs/**"] }), /This widens what its jobs may do\. Merging: a change of src\/api\/\*\* is no longer low, which is in shadow, and merges as the rest does\./);
  assert.match(off(undefined), /a change of docs\/\*\*, src\/api\/\*\* is no longer low/, "and so without its classes");
  assert.doesNotMatch(off({ low: ["docs/**"], person: ["src/api/**"] }), /This widens/, "one that becomes a person's is held back");
  assert.doesNotMatch(said({ ...GRANT, classes: { ...GRANT.classes, low: ["src/i18n/**"] } }), /no longer low/, "where low merges and the rest does not, it opens nothing");
  // Nor where both merge already, or neither does.
  for (const mode of ["merge", "shadow"]) assert.doesNotMatch(forms(ENTRY({ ...GRANT, mode })).preview({ value: { ...GRANT, mode, classes: { ...GRANT.classes, low: ["src/i18n/**"] } } }).summary.join("\n"), /no longer low/, mode);
  // Each of its other parts by itself: more lines, and manifests.
  for (const more of [{ maxLines: 101 }, { allowManifests: true }]) assert.match(said({ ...GRANT, ...more }), /This widens what its jobs may do\. Merging: its grant covers/, JSON.stringify(more));
  assert.doesNotMatch(said({ ...GRANT, maxFiles: 8 }), /second agent/, "and nothing of it where it stays");
  assert.match(f.preview({ value: { ...GRANT, mode: { low: "merge", normal: "merge" } } }).refusal, /mode is switched on its card.*\{"low":"merge","normal":"shadow"\}/);
});

test("its Merging tab, its Edit tab and its Overview say which class merges, and offer the switch to a person who may press it", () => {
  const card = (entry, role) => String(mergingRest(viewOf(entry, role)));
  // How a class stands is on its own line; how a change that spans repositories merges is with the grant in the file.
  assert.match(textOf(mergingMay(viewOf(ENTRY()))), /pi merges it, if its record allows it/);
  assert.match(textOf(card(ENTRY())), /each part merges by itself .* Merge its parts together/);
  assert.match(card(ENTRY()), /name="together" value="true" data-type="json"/);
  assert.match(textOf(card(ENTRY({ ...GRANT, together: true }))), /its parts merge together, in order .* Let each part merge by itself/);
  assert.doesNotMatch(card(ENTRY(), "viewer"), /name="together"/);
  assert.doesNotMatch(card(ENTRY({ ...GRANT, mode: "shadow" }, { type: "cron", id: "tidy", pattern: "0 3 * * *" })), /name="together"/);
  assert.match(textOf(editDoes(viewOf(ENTRY()))), /Merging by itself for low changes, the rest in shadow/);
  // What it does now is its record's to say (issue #1315): the file only asks.
  const bar = (compared, met) => ({ compared, same: compared, met, wrong: [], counted: [] });
  const with_ = (grant, record, kind) => { const v = viewOf(ENTRY(grant)); if (kind) Object.assign(v.data.triggerDetail.trigger, { forge: kind, runKind: kind }); v.data.mergeRecord = record; return [automationStepsLine, mergingMay].map((draw) => textOf(draw(v))); };
  const met = { before: false, classes: { low: bar(10, true), normal: bar(3, false) } }, none = { before: false, classes: { low: bar(3, false), normal: bar(3, false) } };
  const all = { ...GRANT, mode: "merge" };
  assert.match(with_(all, met)[0], /Merge by the worker for low changes, the rest yours/, "its first page says who merges now, and not what the file asks");
  assert.match(with_(all, met)[1], / pi merges it 10 of the last 10 as you chose .* In shadow until its bar: you merge 3 of the last 3\. 7 more decisions open it/);
  for (const [grant, record, step, line] of [
    [all, none, /Merge yours for now/, /In shadow until its bar: you merge/], [undefined, none, /Merge yours for now/, /In shadow until its bar: you merge/],
    [all, { ...none, before: true }, /Merge by the worker, once all is right/, /pi merges it (?!, if)/],
    [all, { unread: true }, /Merge by the worker, if its record allows it/, /pi merges it, if its record allows it/], [all, null, /Merge by the worker, if its record allows it/, /pi merges it, if its record allows it/],
  ]) {
    const [first, tab] = with_(grant, record);
    assert.match(first, step);
    assert.match(tab, line);
    if (record === none) assert.doesNotMatch(first, /Merge by the worker/);
  }
  assert.match(with_(all, met, "azure")[0], /Merge yours for now/, "a grant merges nothing on this forge yet");
  assert.match(with_(all, met, "azure")[1], /In shadow,? on this forge/);
  assert.match(with_(all, met, "gitlab")[0], /Merge by the worker/);
  assert.doesNotMatch(with_(all, met, "gitlab")[1], /on this forge/);
  const stopped = viewOf(ENTRY(all));
  Object.assign(stopped.data, { mergeRecord: met, mergeGateStop: { row: { by: "ops", at: 0 } } });
  assert.match(textOf(automationStepsLine(stopped)), /Merge yours: all merging is stopped/, "whatever its record allows");
  assert.match(textOf(automationStepsLine(viewOf({ ...ENTRY(), run: { ...ENTRY().run, mergeGrant: undefined } }))), /Merge yours, on the forge/);
  assert.deepEqual([grantPart({ modes: { low: "merge", normal: "merge" } }), grantPart({ modes: { normal: "shadow" } }), grantPart(null)], [null, null, null]);
});

test("a run's page says its class, and why the second agent asked for a person, that one to an operator alone", async () => {
  const decision = { v: 1, runId: "gh-1", at: NOW, digest: "d".repeat(64), mode: "merge", outcome: "left", reason: "review-person", head: "a".repeat(40), pullRequest: 5, facts: { review: "person", said: "gh-1", files: { state: "read", files: 1, lines: 2, class: "normal" } } };
  const draw = (role, over = {}) => textOf(runMergeGate({ role, now: NOW, data: { mergeGate: { ...decision, ...over }, mergeNotes: { "gh-1": "It renames a <b>public</b> field." } } }));
  assert.match(draw("operator"), /Class normal .*Why it asks for a person It renames a &lt;b&gt;public/);
  assert.doesNotMatch(draw("viewer"), /renames/);
  assert.match(draw("viewer", { facts: { files: { state: "person", class: "person" } } }), /Class person: always a person's to merge/);
  assert.doesNotMatch(draw("operator", { facts: { files: { state: "floor", floor: "ci" } } }), /Class/, "a change on the floor has none");
  // The words of a model are read for a load an operator's tab may draw, never for another's.
  const asked = [];
  let kind = "github";
  const deps = { now: () => NOW, fleet: { runById: async () => ({ record: { jobId: "gh-1", kind, outcome: "completed" }, source: "local" }), runsPage: async () => ({ runs: [], next: null }) }, mergeGate: { decision: async () => decision, notesOf: async (list) => { asked.push(list.length); return { "gh-1": "why" }; } } };
  const load = async (w) => { try { return await loadPageData("run", { id: "gh-1" }, deps, w); } catch (error) { return { error }; } };
  const [op, viewer, chat] = [await load({ role: "operator" }), await load({ role: "viewer" }), await load({ role: "operator", chat: true })];
  assert.deepEqual([op.mergeNotes, viewer.mergeNotes, chat.mergeNotes, asked.length], [{ "gh-1": "why" }, undefined, undefined, 1], String(op.error ?? ""));
  const shared = await load({ live: true });
  assert.deepEqual(shared.mergeNotes, { "gh-1": "why" }, "a live page keeps it at its next refresh");
  assert.equal(Object.hasOwn(agentReadProjection(shared), "mergeNotes") && agentReadProjection(shared).mergeNotes !== undefined, false, "an agent token's copy keeps no word of it");
  for (kind of ["forgejo", "gitlab", "azure"]) assert.equal((await load({ role: "viewer" })).mergeGate?.reason, "review-person", kind);
  kind = "local";
  assert.equal((await load({ role: "viewer" })).mergeGate, undefined);
});

test("a task's steps: a merge that is a person's by its class says so, and each new reason has its words", () => {
  const land = (reason) => taskChain({ lane: "you", need: "merge-left", grant: true, gate: { outcome: "left", reason }, pr: { state: "open", number: 5 }, forge: "Forgejo" }).find((s) => s.step === "merge").text;
  assert.deepEqual(["set-partly-merged", "class-person", "merge-refused", "too-many-files", "unknown", "one of a later release"].map(land), Array(6).fill("yours, on Forgejo"), "nothing else merges what the gate left");
  for (const reason of ["test-open", "run-waits", ...TASK_OPEN_REASONS]) assert.equal(land(reason), "by its merge grant", `${reason}: its answer starts a run whose gate looks again`);
  const you = (reason) => taskChain({ lane: "you", need: "merge-left", gate: { outcome: "left", reason }, pr: { state: "open", number: 5 }, forge: "GitHub" }).find((s) => s.state === "you")?.text;
  assert.deepEqual(["class-person", "review-person", "main-fails", "parts-not-ready", "set-partly-merged"].map(you), ["a file that is a person's", "the review asks for a look", "main still fails", "its other parts", "the rest of its change"]);
});

test("the page to change it and its project's Overview say the class too, and a grant of one mode reads as it did", async () => {
  const edit = async (grant) => textOf(await drawAutomation({ page: "trigger-edit", file: { grant } }));
  const some = await edit(CLASSED);
  assert.match(some, /Merging by itself for low changes, the rest in shadow/);
  const all = await edit({ ...GRANT, classes: undefined, mode: "merge" });
  assert.match(all, /Merging by itself, for what its grant allows/);
  const home = async (mergeGrant) => textOf((await drawProjectPage("project-home", { query: "id=api", triggers: [{ index: 0, type: "label", name: "Fix", forge: "github", any: ["pi:fix"], flow: "fix", mergeGrant }] })).html);
  assert.match(await home({ mode: "merge", modes: { low: "merge", normal: "shadow" } }), /its merge grant merges low changes, once its record allows it/);
  assert.match(await home({ mode: "merge", modes: { low: "merge", normal: "merge" } }), /its merge grant merges, once its record allows it/);
});

test("a task whose change is of a class in shadow is a person's to merge, whatever another class of its grant does", async () => {
  const triggers = { triggers: [{ type: "cron", id: "tidy", folder: "/srv/site", index: 0 }, { type: "label", any: ["pi:frontend"], forge: "github", index: 1, review: { flow: "review" }, mergeGrant: { mode: "merge", modes: { low: "merge", normal: "shadow" }, from: ["label"], paths: ["src/**"], maxFiles: 5, maxLines: 200 } }] };
  const merge = async (mode) => /<b>Merge<\/b>.*?<small>(.*?)<\/small>/s.exec(await chainTask({ gate: { outcome: "waiting", reason: null, mode, at: NOW } }, { triggers }))?.[1];
  assert.doesNotMatch(textOf(await merge("shadow")), /merge grant/);
  assert.match(textOf(await merge("merge")), /merge grant/);
});
