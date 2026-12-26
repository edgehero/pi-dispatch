// Whether a group of questions can have a fix drafted, on what model, and what a page holds of a draft (issue #1314,
// `DES-FIX-DRAFT`): the one judgement the page and the paid preview share.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FIX_DRAFT_ROOM_MIN, triggerDigestOf } from "@edgehero/pi-dispatch/fix-draft";
import { FIX_DRAFT_NOT, fixDraftAsk, fixDraftModel, fixDraftShown, groupDraft, takesInstructions } from "../src/fix-draft-view.mjs";

const group = { id: "a".repeat(32), scopeId: "b".repeat(64), project: "web", repo: "acme/web", triggerIndex: 1 };
const label = { on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix", instructions: "Use pnpm." } };
const cron = { on: { type: "cron", id: "tidy", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/x", flow: "tidy", task: "x" } };
const facts = { group, config: { capture: true }, entries: [cron, label], projects: [{ id: "web" }] };
const ask = (over = {}) => fixDraftAsk({ ...facts, ...over });

test("a draft is asked for with the group's own automation as the file has it now, and nothing of the questions", () => {
  const { fields, terms } = ask();
  assert.deepEqual(fields, { groupId: group.id, scopeId: group.scopeId, project: "web", member: "github:acme/web", index: 1, triggerDigest: triggerDigestOf(label), model: terms.model, capMicros: terms.capMicros });
  assert.equal(ask({ group: { ...group, project: undefined } }).fields.project, null, "a repository of no project can have one too");
});

test("each reason none can be drafted, by what the files say, and each in words", () => {
  const full = { ...label, run: { ...label.run, instructions: "x".repeat(2000 - FIX_DRAFT_ROOM_MIN) } };
  const said = {
    off: ask({ config: { capture: true, fixDraft: { maxCostUsd: "0" } } }),
    project: ask({ projects: [{ id: "web", optOut: ["merge-shadow", "fix-drafts"] }] }),
    projects: ask({ projects: null }),
    trigger: ask({ group: { ...group, triggerIndex: 0 } }),
    room: ask({ entries: [cron, full] }),
    repository: ask({ entries: [cron, { ...label, run: { ...label.run, kind: "local" } }] }),
  };
  assert.deepEqual(Object.keys(said).sort(), Object.keys(FIX_DRAFT_NOT).sort(), "every reason has a case");
  for (const [why, got] of Object.entries(said)) assert.deepEqual(got, { not: why });
  // Another project's opt-out is its own, and an automation that is gone or was never read takes none.
  assert.ok(ask({ projects: [{ id: "api", optOut: ["fix-drafts"] }, { id: "web", optOut: ["merge-shadow"] }] }).fields);
  for (const entries of [null, [], [cron]]) assert.deepEqual(ask({ entries }), { not: "trigger" });
  assert.deepEqual([label, cron, { on: { type: "watch" } }, { on: { type: "after_merge" } }, null].map(takesInstructions), [true, false, false, false, false]);
});

test("the preview names the model the worker would take: the file's own, a role's, or the deployment's where only the default names the role", () => {
  const modelRoles = { default: { strong: "anthropic/big" }, projects: { web: { strong: "openai/web" } } };
  const of = (terms, over = {}) => fixDraftModel({ terms, modelRoles, project: null, fallback: "anthropic/house", ...over });
  assert.deepEqual(of({ model: "openai/x" }), { ref: "openai/x", role: null });
  assert.deepEqual(of({ model: "role:strong", declared: true }), { ref: "anthropic/big", role: "strong" });
  assert.deepEqual(of({ model: "role:strong", declared: true }, { modelRoles: {} }), { unknown: "strong" });
  assert.deepEqual(of({ model: "role:strong", declared: false }, { modelRoles: {} }), { ref: "anthropic/house", role: null });
});

const draft = { id: "00000000000000d1", groupId: group.id, index: 1, triggerDigest: triggerDigestOf(label), state: "drafted", sentence: "Export dates as ISO 8601.", because: "Each run asked.", runs: ["run-1", "run-2"], addresses: ["run-1"], skill: true, capMicros: 200_000, costMicros: 40_000, host: "mini1" };

test("a group carries its own draft, and says when the automation changed under it", () => {
  const of = (over = {}) => groupDraft({ ...facts, drafts: [draft], ...over });
  assert.deepEqual([of().draftNot, of().draft.unusable, of().room], [null, null, 2000 - "Use pnpm.\n".length]);
  assert.equal(of({ drafts: [{ ...draft, groupId: "c".repeat(32) }] }).draft, undefined, "another group's is not its own");
  assert.equal(of({ drafts: null }).draft, undefined, "nor is one that could not be read");
  assert.equal(of({ entries: [cron, { ...label, run: { ...label.run, flow: "other" } }] }).draft.unusable, "changed");
  assert.equal(of({ group: { ...group, triggerIndex: 0 } }).room, null);
});

test("a page's copy holds the closed fields of a draft and never the runs' ids, and is the same when it is projected again", () => {
  const shown = fixDraftShown({ ...draft, scopeId: group.scopeId, by: "sam", private: "text" });
  assert.deepEqual(shown, { id: draft.id, jobId: `fix-draft-${draft.id}`, state: "drafted", sentence: draft.sentence, because: draft.because, read: 2, addresses: 1, skill: true, why: null, unusable: null, capMicros: 200_000, costMicros: 40_000, host: "mini1" });
  assert.deepEqual(fixDraftShown(shown), shown);
  for (const bad of [null, {}, { ...draft, id: "x" }, { ...draft, state: "applied" }, { ...draft, sentence: "" }, { ...draft, sentence: "a\u202eb" }, { ...draft, sentence: "a\nb" }]) assert.equal(fixDraftShown(bad), null, JSON.stringify(bad));
  assert.equal(fixDraftShown({ ...draft, state: "failed", why: "cap" }).sentence, null, "one that failed shows no sentence");
  assert.deepEqual([fixDraftShown({ ...draft, state: "failed", why: "made up" }).why, fixDraftShown({ ...draft, because: "a\u0007" }).because, fixDraftShown({ ...draft, costMicros: -1 }).costMicros], [null, null, null]);
});
