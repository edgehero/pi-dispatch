import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseProposalConfig } from "@edgehero/pi-dispatch/model-proposal-config";
import { modelChecksFields, modelChecksOf, modelChecksPath, planModelChecks, readModelChecks } from "../src/model-checks-file.mjs";
import { writeModelProposals } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361: `model-proposals.json` as a form. What it writes is what doctor's own parser reads, and nothing is written over a file
// nobody could read or that another person changed.

const FILE = { version: 1, lifecycleProviders: ["anthropic"], proxyUrl: "http://127.0.0.1:3128", noticeDays: 60, replacements: { "openai/old": "openai/new" }, routes: [{ model: "anthropic/claude-sonnet-5-5", alternative: "my-gateway/claude-sonnet-5-5" }] };
const world = (value = null) => { const dir = tempDir("model-checks-"); if (value !== null) fs.writeFileSync(modelChecksPath(dir), typeof value === "string" ? value : JSON.stringify(value)); return { dir, held: () => readModelChecks({ dir }) }; };
const form = (over = {}) => ({ seen: null, anthropic: true, proxyUrl: "http://127.0.0.1:3128", noticeDays: "", replacements: "", routes: "", ...over });

test("the file comes back from its own form as it was, and an emptied field is gone from it", () => {
  const w = world(FILE);
  const fields = modelChecksFields(w.held());
  assert.deepEqual([fields.anthropic, fields.openai, fields.noticeDays, fields.replacements, fields.routes], [true, false, "60", "openai/old = openai/new", "anthropic/claude-sonnet-5-5 = my-gateway/claude-sonnet-5-5"]);
  assert.deepEqual(modelChecksOf(fields).value, FILE);
  assert.deepEqual(modelChecksOf({ ...fields, noticeDays: "", replacements: " \n", routes: "" }).value, { version: 1, lifecycleProviders: ["anthropic"], proxyUrl: "http://127.0.0.1:3128" });
  assert.deepEqual(modelChecksOf({ ...fields, anthropic: undefined, proxyUrl: "", noticeDays: "", replacements: "", routes: "" }).value, { version: 1, lifecycleProviders: [] });
});

test("whatever the form takes, doctor's parser loads", () => {
  for (const body of [form(), form({ openai: true, noticeDays: "365", replacements: "a/b = c/d\r\n\n e/f=g/h " }), form({ anthropic: undefined, routes: "openrouter/a/b = own/a/b" })]) {
    const got = modelChecksOf(body);
    assert.ok(got.value, got.refusal);
    parseProposalConfig(JSON.stringify(got.value));
  }
  assert.deepEqual(modelChecksOf(form({ replacements: "a/b = c/d\r\n\n e/f=g/h " })).value.replacements, { "a/b": "c/d", "e/f": "g/h" });
});

test("each field that cannot be is refused by its own name, and nothing it says is drawn raw", () => {
  const no = (over, re) => assert.match(modelChecksOf(form(over)).refusal ?? "", re, JSON.stringify(over));
  no({ proxyUrl: "" }, /only through a proxy you name/);
  for (const proxyUrl of ["http://user:pass@h:1", "ftp://h", "http://h/x", "http://h?x=1", "nope"]) no({ proxyUrl }, /The proxy is an http or https address/);
  for (const noticeDays of ["0", "366", "2.5", "-1", "x"]) no({ noticeDays }, /whole number from 1 to 365, or empty for 90/);
  no({ replacements: "a/b = c/d\nnonsense" }, /Replacements you checked, line 2/);
  no({ replacements: "a/b = c/d\na/b = e/f" }, /a\/b is there twice/);
  no({ replacements: "a/b = a/b" }, /both sides are a\/b/);
  no({ routes: "a/b" }, /cheaper elsewhere, line 1/);
  no({ routes: Array.from({ length: 101 }, (_, i) => `a/b${i} = c/d`).join("\n") }, /at most 100 lines/);
});

test("the plan says whom it asks, what else that needs, and that the question is free", () => {
  const w = world();
  const { plan } = planModelChecks(form({ seen: w.held().digest, openai: true, replacements: "a/b = c/d" }), w.held());
  const said = [plan.title, ...plan.summary].join(" ");
  assert.match(said, /Doctor asks Anthropic and OpenAI which models retire/);
  assert.match(said, /once a day at least, through http:\/\/127\.0\.0\.1:3128\. The question is free\. It warns 90 days before\./);
  assert.match(said, /api\.anthropic\.com in this machine's egress-allowlist\.conf and ANTHROPIC_API_KEY/);
  assert.match(said, /1 replacement you checked, 0 cheaper routes\. It changes no role and starts no run/);
  assert.match(planModelChecks(form({ seen: w.held().digest, anthropic: undefined }), w.held()).plan.title, /asks no provider/);
});

test("a form drawn before another person's change is refused, and so is one over a file nobody can read", () => {
  const w = world(FILE);
  const seen = w.held().digest;
  assert.ok(planModelChecks(form({ seen }), w.held()).plan);
  fs.writeFileSync(modelChecksPath(w.dir), JSON.stringify({ ...FILE, noticeDays: 30 }));
  const late = planModelChecks(form({ seen }), w.held());
  assert.deepEqual([late.status, /changed since this page was drawn/.test(late.refusal)], [409, true]);
  for (const [value, word] of [["{", /does not load/], ['{"version":2}', /does not load/]]) {
    const bad = world(value);
    assert.equal(modelChecksFields(bad.held()), null);
    assert.match(planModelChecks(form({ seen: bad.held().digest }), bad.held()).refusal, word);
  }
  const link = world();
  fs.symlinkSync("/etc/hosts", modelChecksPath(link.dir));
  assert.equal(link.held().state, "unreadable");
  assert.match(planModelChecks(form(), readModelChecks({ dir: null })).refusal, /does not know its deployment folder/);
});

test("the write is doctor's to load, keeps what another wrote meanwhile, and Undo puts the old checks back", () => {
  const w = world(FILE);
  const path = modelChecksPath(w.dir);
  const before = fs.readFileSync(path, "utf8");
  const { plan } = planModelChecks(form({ seen: w.held().digest, noticeDays: "30" }), w.held());
  assert.deepEqual(writeModelProposals({ path, text: plan.text, expect: [{ path, text: before }] }).ok, true);
  assert.equal(w.held().value.noticeDays, 30);
  assert.equal(w.held().digest, plan.next, "Undo's form is of the file that was written");
  const undo = planModelChecks({ ...plan.back, seen: plan.next }, w.held());
  fs.writeFileSync(path, JSON.stringify({ ...FILE, noticeDays: 7 }));
  assert.match(writeModelProposals({ path, text: undo.plan.text, expect: [{ path, text: plan.text }] }).invalid, /changed/);
  assert.equal(w.held().value.noticeDays, 7);
  assert.match(writeModelProposals({ path, text: "{}" }).invalid, /does not load/);
  fs.writeFileSync(path, "{");
  assert.match(writeModelProposals({ path, text: plan.text }).invalid, /does not load/);
  const fresh = world();
  assert.equal(writeModelProposals({ path: join(fresh.dir, "model-proposals.json"), text: plan.text }).ok, true);
});
