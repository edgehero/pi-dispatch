import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { parseSkillMeta, findSiblingMentions } from "../src/graph-model.mjs";

test("graph-model.mjs is pure: no fs, no child_process, no redis, no queue, no env", () => {
  // The purity guard comes FIRST (the render.mjs/panel.mjs/costs.mjs pattern): this module receives
  // bytes and returns meaning, and the day it grows an import is the day the graph stops being
  // testable offline and the read-model stops being the admin's one I/O funnel.
  const src = readFileSync(fileURLToPath(new URL("../src/graph-model.mjs", import.meta.url)), "utf8");
  assert.ok(!/node:fs|node:child_process|ioredis|bullmq|process\.env|readFileSync|execFile/.test(src), "graph-model must stay pure");
});

// ---- parseSkillMeta ----

test("parseSkillMeta reads name and description from the leading frontmatter", () => {
  const meta = parseSkillMeta('---\nname: tidy\ndescription: Format and fix lint.\nai-trigger: allow\n---\nBody.\n');
  assert.deepEqual(meta, { name: "tidy", description: "Format and fix lint." });
});

test("parseSkillMeta strips a BOM, normalises CRLF, and unwraps double quotes", () => {
  const meta = parseSkillMeta('\uFEFF---\r\nname: "quoted name"\r\ndescription: d\r\n---\r\n');
  assert.deepEqual(meta, { name: "quoted name", description: "d" });
});

test("parseSkillMeta returns nulls for absent frontmatter, absent keys, and non-strings", () => {
  const empty = { name: null, description: null };
  assert.deepEqual(parseSkillMeta("no frontmatter here"), empty);
  assert.deepEqual(parseSkillMeta("---\nother: x\n---\n"), empty);
  assert.deepEqual(parseSkillMeta(""), empty);
  assert.deepEqual(parseSkillMeta(null), empty);
  assert.deepEqual(parseSkillMeta(42), empty);
});

test("parseSkillMeta clips a hostile oversized value rather than refusing the skill", () => {
  const meta = parseSkillMeta(`---\nname: ${"x".repeat(500)}\n---\n`);
  assert.equal(meta.name.length, 121, "120 chars plus the ellipsis");
  assert.ok(meta.name.endsWith("…"));
});

test("parseSkillMeta reads only the LEADING block, never a --- fence later in the body", () => {
  const meta = parseSkillMeta("Body first.\n---\nname: sneaky\n---\n");
  assert.deepEqual(meta, { name: null, description: null }, "frontmatter is leading-only, like the gate's scanner");
});

// ---- findSiblingMentions ----

test("findSiblingMentions finds word-boundary sibling names and misses substrings", () => {
  const text = "After the build finishes, chain the open-pr flow. Nothing here says prefix-fix.";
  const mentions = findSiblingMentions(text, ["open-pr", "fix", "absent-skill"]);
  assert.deepEqual(
    mentions.map((m) => m.name),
    ["open-pr"],
    "fix must not fire inside prefix-fix, and absent names must not appear",
  );
});

test("findSiblingMentions marks a mention strong only near chaining vocabulary", () => {
  const strong = findSiblingMentions('Write /outbox/request-1.json with {"flow": "open-pr"}.', ["open-pr"]);
  assert.deepEqual(strong, [{ name: "open-pr", strong: true }]);

  const weak = findSiblingMentions(`See also the open-pr skill for context.${" filler".repeat(60)} outbox`, ["open-pr"]);
  assert.deepEqual(weak, [{ name: "open-pr", strong: false }], "vocabulary beyond the radius must not promote the mention");
});

test("findSiblingMentions is total: bad inputs yield [], and a self-shaped name list is fine", () => {
  assert.deepEqual(findSiblingMentions(null, ["a"]), []);
  assert.deepEqual(findSiblingMentions("text", null), []);
  assert.deepEqual(findSiblingMentions("text", [42, "", null]), []);
});

// ---- buildGraphModel (the assembler; DES-GRAPH-EDGE-DERIVATION's honesty rules live here) ----

import { buildGraphModel, triggerMatchLabel, GRAPH_EDGE_KINDS, GRAPH_FLAGS, GRAPH_NODE_KINDS } from "../src/graph-model.mjs";

test("the edge, flag and node-kind vocabularies are the LITERAL closed sets, frozen", () => {
  // Every consumer switches on these strings; a producer minting a new one without a renderer arm
  // must go red HERE, not render as nothing. Change these on purpose and say why in the commit body.
  assert.deepEqual([...GRAPH_EDGE_KINDS], ["config", "declared", "observed", "potential", "cron-rearm"]);
  assert.deepEqual(
    [...GRAPH_FLAGS],
    ["no-skill", "charset-invalid", "orphan", "ai-reachable-no-trigger", "injected-ai-trigger", "unread", "pr-spend-loop-risk"],
  );
  // Issue #188 grew the KINDS (tier nodes, the softened state) and closed the set; the edge and flag
  // vocabularies above are byte-unchanged by it, which is what keeps REQ-TOPOLOGY-GRAPH (h) literally true.
  assert.deepEqual(
    [...GRAPH_NODE_KINDS],
    ["trigger", "skill", "skill-missing", "skill-unverified", "skill-not-at-head", "injected", "overlay", "staged"],
  );
  assert.ok(Object.isFrozen(GRAPH_EDGE_KINDS) && Object.isFrozen(GRAPH_FLAGS) && Object.isFrozen(GRAPH_NODE_KINDS));
});

// One canned deployment the assembler tests share: a local folder with a healthy chain pair, an
// orphan, an AI-reachable skill, a sub-skill, plus a github label trigger and a dangling cron.
const CANNED = () => ({
  triggers: {
    triggers: [
      { type: "cron", index: 0, id: "nightly", pattern: "0 3 * * *", folder: "/srv/site", flow: "build-report", model: null, packages: true, image: null, skillsDir: null, instructions: false, resume: false },
      { type: "label", index: 1, any: ["ai"], all: [], none: [], flow: "triage", packages: true, image: null, skillsDir: null, instructions: false, resume: false, replicas: null, forge: "github" },
      { type: "cron", index: 2, id: "gone", pattern: "0 4 * * *", folder: "/srv/site", flow: "deleted-flow", model: null, packages: true, image: null, skillsDir: null, instructions: false, resume: false },
    ],
  },
  schedulers: [{ key: "nightly", name: "nightly", pattern: "0 3 * * *", every: null, next: "2026-08-12T03:00:00.000Z", overdueMs: null }],
  folderSkills: {
    "/srv/site": {
      head: "abc123",
      truncated: false,
      unreachable: null,
      skills: [
        { name: "build-report", isSub: false, group: null, aiTrigger: true, meta: { name: "build-report", description: "d" }, mentions: [{ name: "notify", strong: true }], unread: false },
        { name: "notify", isSub: false, group: null, aiTrigger: true, meta: null, mentions: [], unread: false },
        { name: "old-import", isSub: false, group: null, aiTrigger: false, meta: null, mentions: [], unread: false },
        { name: "group/sub", isSub: true, group: "group", aiTrigger: false, meta: null, mentions: [], unread: false },
        { name: "group", isSub: false, group: null, aiTrigger: false, meta: null, mentions: [], unread: false },
      ],
    },
  },
  injectedSkills: { "/inj": { skills: [{ name: "tidy", aiTrigger: true }], truncated: false, unreachable: null } },
  // Known-empty tier reads (issue #188): the session can see the global pi dir and both tiers hold
  // nothing, so a miss is a KNOWN miss and `deleted-flow` stays red. Null here would mean "tier not
  // checkable" and soften every dangling assertion below.
  overlaySkills: { skills: [], truncated: false, unreachable: null },
  stagedSkills: { skills: [], unenumerable: [], truncated: false },
  cronStats: { byId: { nightly: { runs: 41, lastOutcome: "completed", lastEndedAt: "2026-08-11T00:00:00.000Z" }, gone: { runs: 0, lastOutcome: null, lastEndedAt: null } } },
  runJoin: { byIndex: { 1: { runs: 12, lastOutcome: "completed", lastEndedAt: "2026-08-11T01:00:00.000Z" } }, unattributed: 2 },
  chainEdges: { edges: [{ parentFlow: "build-report", childFlow: "notify", target: "local:site", count: 3, lastEndedAt: "2026-08-10T00:00:00.000Z" }], refusals: { "build-report": 1 }, truncated: false },
  caps: { chainDepthMax: 1, chainMaxPerJob: 2, windowDays: 30 },
  nowMs: 1770000000000,
});

test("buildGraphModel: a cron trigger takes its scheduler by key alone, never by BullMQ's job name or a shared pattern", () => {
  // The worker upserts every scheduler under its trigger's id and names its runs "local": a trigger with that id matched
  // every scheduler by name, and one whose own scheduler is not registered took another's next fire by its pattern.
  const base = CANNED();
  const own = { key: "nightly", name: "local", pattern: "0 3 * * *", every: null, next: "2026-08-12T03:00:00.000Z", overdueMs: null };
  const other = { key: "weekly", name: "local", pattern: "0 4 * * *", every: null, next: "2026-08-13T04:00:00.000Z", overdueMs: 5000 };
  const triggers = { triggers: [{ ...base.triggers.triggers[0] }, { ...base.triggers.triggers[2], id: "local" }] };
  const m = buildGraphModel({ ...base, triggers, schedulers: [own, other], nowMs: base.nowMs });
  assert.equal(m.nodes.find((n) => n.id === "trigger:0").next, own.next, "its own key");
  const local = m.nodes.find((n) => n.id === "trigger:2");
  assert.deepEqual([local.next, local.overdueMs], [null, null], "no scheduler's key is local, whatever its job name");
  const shared = buildGraphModel({ ...base, triggers: { triggers: [{ ...base.triggers.triggers[2] }] }, schedulers: [other], nowMs: base.nowMs });
  assert.deepEqual([shared.nodes.find((n) => n.id === "trigger:2").next], [null], "gone's pattern is weekly's, its key is not");
});

test("buildGraphModel: config edges always, cron joins by id, forge joins by persisted index", () => {
  const m = buildGraphModel(CANNED());
  const configs = m.edges.filter((e) => e.kind === "config");
  assert.equal(configs.length, 3, "every trigger naming a flow gets its config edge, dangling included");

  const nightly = m.nodes.find((n) => n.id === "trigger:0");
  assert.equal(nightly.runs, 41, "cron stats join by scheduler id");
  assert.equal(nightly.next, "2026-08-12T03:00:00.000Z", "the resident scheduler's next fire rides the node");

  const label = m.nodes.find((n) => n.id === "trigger:1");
  assert.equal(label.runs, 12, "forge stats join by the persisted raw index");
  assert.equal(label.folderKey, "forge:github");

  const forgeGroup = m.folders.find((f) => f.key === "forge:github");
  assert.equal(forgeGroup.unreachable, "remote-repo", "a forge repo is not on this host; its skills are unverifiable, not dangling");
  const forgeFlow = m.nodes.find((n) => n.id === "skill:forge:github:triage");
  assert.equal(forgeFlow.kind, "skill-unverified", "an unverified flow is a DIFFERENT kind from skill-missing, on purpose");
});

test("buildGraphModel: a command trigger draws its node carrying command, with no config edge and no dangling flag", () => {
  const inputs = CANNED();
  // A command trigger (issue #189) names no flow: `flow: null, command: "..."` is what the display
  // normalizer yields for a `run.command` entry.
  inputs.triggers.triggers.push({ type: "comment", index: 3, phrase: "@pi deploy", flow: null, command: "deploy prod", packages: true, image: null, skillsDir: null, instructions: false, resume: false, replicas: null, forge: "github" });
  const m = buildGraphModel(inputs); // must not throw -- a command names no SKILL.md to resolve
  const node = m.nodes.find((n) => n.id === "trigger:3");
  assert.equal(node.kind, "trigger");
  assert.equal(node.command, "deploy prod", "the node carries the command, so issue #188's display half has the fact");
  assert.equal(node.flow, null);
  // The config-edge machinery is guarded on `typeof t.flow === "string"`: a command trigger draws no
  // config edge and mints no skill-missing endpoint -- a command is not a dangling flow.
  assert.equal(m.edges.filter((e) => e.kind === "config" && e.from === "trigger:3").length, 0, "no flow, no config edge");
  assert.ok(!m.nodes.some((n) => n.id === "skill:forge:github:deploy"), "no skill-missing node is minted for a command");
  assert.ok(!m.flags.some((f) => f.nodeId === "trigger:3"), "no no-skill/charset-invalid flag on a command trigger");
});

test("buildGraphModel: dangling is precise -- no-skill only where enumeration SUCCEEDED", () => {
  const m = buildGraphModel(CANNED());
  const flags = m.flags.filter((f) => f.flag === "no-skill");
  assert.deepEqual(flags.map((f) => f.nodeId), ["trigger:2"], "only the cron whose enumerated folder lacks the flow");
  assert.ok(m.nodes.some((n) => n.id === "skill:folder:/srv/site:deleted-flow" && n.kind === "skill-missing"), "the dangling edge still has a visible end");

  // The negative claim: an UNREACHABLE folder must produce zero dangling flags.
  const inputs = CANNED();
  inputs.folderSkills["/srv/site"] = { head: null, skills: [], truncated: false, unreachable: "not-a-git-repo" };
  const m2 = buildGraphModel(inputs);
  assert.equal(m2.flags.filter((f) => f.flag === "no-skill").length, 0, "a read that never happened proves nothing (deny != no-skill)");
  assert.equal(m2.edges.filter((e) => e.kind === "config").length, 3, "the config edges still draw; the folder says unverified instead");
});

test("buildGraphModel: charset-invalid run.flow is its own flag, distinct from no-skill", () => {
  const inputs = CANNED();
  inputs.triggers.triggers.push({ type: "cron", index: 3, id: "bad", pattern: "0 5 * * *", folder: "/srv/site", flow: "Tidy/../up", model: null, packages: true, image: null, skillsDir: null, instructions: false, resume: false });
  const m = buildGraphModel(inputs);
  const flag = m.flags.find((f) => f.flag === "charset-invalid");
  assert.equal(flag.nodeId, "trigger:3");
  assert.equal(m.flags.filter((f) => f.flag === "no-skill" && f.nodeId === "trigger:3").length, 0, "invalid-name never doubles as no-skill: the gate would answer deny, not no-skill");
});

test("buildGraphModel: observed edges come only from records, potential only from mentions, and they never blur", () => {
  const m = buildGraphModel(CANNED());
  const observed = m.edges.filter((e) => e.kind === "observed");
  assert.equal(observed.length, 1);
  assert.equal(observed[0].count, 3, "an observed edge carries its count; that is what observed MEANS");
  assert.equal(observed[0].from, "skill:folder:/srv/site:build-report");
  assert.equal(observed[0].to, "skill:folder:/srv/site:notify");

  const potential = m.edges.filter((e) => e.kind === "potential");
  assert.equal(potential.length, 1);
  assert.deepEqual(
    { strong: potential[0].strong, eligible: potential[0].eligible },
    { strong: true, eligible: true },
    "a mention is labelled by its evidence; eligibility is the target's own gate fact",
  );
  assert.equal("count" in potential[0], false, "a potential edge NEVER carries a count -- counts are what observed means");

  // Gate-eligibility alone draws NO edge: notify allows ai-trigger but mentions nobody, so there is
  // no notify -> * potential edge. Eligibility is a node badge, not an all-pairs fabric.
  assert.equal(potential.filter((e) => e.from === "skill:folder:/srv/site:notify").length, 0);
});

test("buildGraphModel: an observed edge with no unique folder to hang on is DROPPED and counted, never guessed", () => {
  const inputs = CANNED();
  inputs.chainEdges.edges.push({ parentFlow: "a", childFlow: "b", target: "local:elsewhere", count: 1, lastEndedAt: null });
  const m = buildGraphModel(inputs);
  assert.equal(m.edges.filter((e) => e.kind === "observed").length, 1, "only the resolvable edge draws");
  assert.equal(m.meta.droppedObservedEdges, 1, "the drop is counted, because a silent drop reads as covered-everything");
});

test("buildGraphModel: cron-rearm is the one config self-edge, labelled with the pattern", () => {
  const m = buildGraphModel(CANNED());
  const rearms = m.edges.filter((e) => e.kind === "cron-rearm");
  assert.deepEqual(
    rearms.map((e) => [e.from, e.to, e.label]),
    [["trigger:0", "trigger:0", "0 3 * * *"], ["trigger:2", "trigger:2", "0 4 * * *"]],
    "every cron trigger re-arms by definition; webhook triggers never do",
  );
});

test("buildGraphModel: orphan and AI-reachable are distinct facts, sub-skills are neither", () => {
  const m = buildGraphModel(CANNED());
  const flagsFor = (id) => m.flags.filter((f) => f.nodeId === id).map((f) => f.flag);
  assert.deepEqual(flagsFor("skill:folder:/srv/site:old-import"), ["orphan"], "no trigger, no ai-trigger, no mention: dead by every path");
  assert.deepEqual(flagsFor("skill:folder:/srv/site:notify"), ["ai-reachable-no-trigger"], "ai-trigger: allow keeps it reachable, so it is NOT an orphan");
  assert.deepEqual(flagsFor("skill:folder:/srv/site:group/sub"), [], "a sub-skill can never be a flow, so it is never an orphan candidate");
  assert.deepEqual(flagsFor("injected:/inj:tidy"), ["injected-ai-trigger"], "the OQ-022 silent no-op badges loudly here");
});

test("buildGraphModel: the pr-spend-loop signature badges pull_request triggers on opened/synchronize", () => {
  const inputs = CANNED();
  inputs.triggers.triggers.push({ type: "pull_request", index: 3, action: ["opened", "synchronize"], any: [], all: [], none: [], flow: "review", packages: true, image: null, skillsDir: null, instructions: false, resume: false, replicas: null, forge: "github" });
  const m = buildGraphModel(inputs);
  assert.deepEqual(m.flags.filter((f) => f.flag === "pr-spend-loop-risk").map((f) => f.nodeId), ["trigger:3"]);
});

test("buildGraphModel: caps ride every model, and a cron folder outside the enumeration still draws", () => {
  const m = buildGraphModel(CANNED());
  assert.deepEqual(m.caps, { chainDepthMax: 1, chainMaxPerJob: 2, sameFolderOnly: true, windowDays: 30 });

  const inputs = CANNED();
  inputs.triggers.triggers.push({ type: "cron", index: 3, id: "x", pattern: "0 6 * * *", folder: "/srv/unscanned", flow: "f", model: null, packages: true, image: null, skillsDir: null, instructions: false, resume: false });
  const m2 = buildGraphModel(inputs);
  const group = m2.folders.find((f) => f.path === "/srv/unscanned");
  assert.equal(group.unreachable, "not-enumerated", "the folder cap must not silently lose a trigger's edge");
  assert.ok(m2.edges.some((e) => e.from === "trigger:3" && e.kind === "config"));
  assert.equal(m2.flags.filter((f) => f.nodeId === "trigger:3" && f.flag === "no-skill").length, 0, "and no dangling flag attaches to a read that never happened");
});

test("buildGraphModel is total: empty and malformed inputs yield an empty well-formed model", () => {
  for (const input of [undefined, {}, { triggers: { missing: true } }, { triggers: { invalid: "nope" }, chainEdges: "x", folderSkills: null }]) {
    const m = buildGraphModel(input);
    assert.deepEqual(m.nodes, []);
    assert.deepEqual(m.edges, []);
    assert.equal(m.caps.sameFolderOnly, true, "the same-folder rule is structural, stated even on an empty model");
  }
  assert.equal(buildGraphModel({ triggers: { missing: true } }).meta.triggersMissing, true);
  assert.equal(buildGraphModel({ triggers: { invalid: "bad json" } }).meta.triggersInvalid, "bad json");
});

test("buildGraphModel: meta carries the honesty counters (unattributed, refusals, truncation)", () => {
  const m = buildGraphModel(CANNED());
  assert.equal(m.meta.unattributedRuns, 2, "runs the current triggers file cannot claim are said, not hidden");
  assert.deepEqual(m.meta.chainRefusals, { "build-report": 1 });
  assert.deepEqual(m.meta.truncated, { folders: false, skills: false, edges: false });
  assert.equal(m.meta.generatedAt, 1770000000000);
});

// ---- review-driven honesty hardening (adversarial + code review findings) ----

test("an observed edge into an UNREACHABLE folder is dropped and counted, never phantom-badged", () => {
  // Without this, the edge minted skill-missing endpoints off a read that never happened -- a red
  // "[missing at HEAD]" on a folder whose HEAD was never read -- and the renderers then skipped the
  // edge row anyway, with droppedObservedEdges still claiming zero (review finding).
  const inputs = CANNED();
  inputs.folderSkills["/srv/site"] = { head: null, skills: [], truncated: false, unreachable: "not-a-git-repo" };
  const m = buildGraphModel(inputs);
  assert.equal(m.edges.filter((e) => e.kind === "observed").length, 0, "no observed edge hangs on an unreadable folder");
  assert.equal(m.meta.droppedObservedEdges, 1, "and the drop is counted, not silent");
  assert.equal(m.nodes.filter((n) => n.kind === "skill-missing").length, 0, "no phantom missing-at-HEAD endpoints");
});

test("a cron entry with no folder still draws its trigger and config edge, on a group that says so", () => {
  const inputs = CANNED();
  inputs.triggers.triggers.push({ type: "cron", index: 3, id: "broken", pattern: "0 5 * * *", folder: null, flow: "f", model: null, packages: true, image: null, skillsDir: null, instructions: false, resume: false });
  const m = buildGraphModel(inputs);
  const group = m.folders.find((f) => f.key === "folder:(none)");
  assert.equal(group.unreachable, "no-folder", "the broken entry is exactly what an operator needs to see");
  assert.ok(m.edges.some((e) => e.from === "trigger:3" && e.kind === "config"), "every trigger naming a flow gets its edge, ALWAYS");
});

test("an unreadable injected skills dir surfaces in meta, so the OQ-022 badge cannot silently vanish", () => {
  const inputs = CANNED();
  inputs.injectedSkills["/broken"] = { skills: [], truncated: false, unreachable: "unreadable" };
  const m = buildGraphModel(inputs);
  assert.deepEqual(m.meta.injectedUnreachable, ["/broken"]);
  assert.deepEqual(buildGraphModel(CANNED()).meta.injectedUnreachable, [], "readable dirs report nothing");
});

test("collectGraphInputs' folder cap flag reaches meta.truncated.folders", () => {
  // It was hardcoded false, so the cap-reached banner could never fire on any surface (review finding).
  const m = buildGraphModel({ ...CANNED(), foldersTruncated: true });
  assert.equal(m.meta.truncated.folders, true);
});

test("findSiblingMentions marks strong on ANY occurrence near the vocabulary, not only the first", () => {
  const text = `See the notify skill for background.${" filler".repeat(60)} Then write /outbox/request-1.json with {"flow": "notify"}.`;
  assert.deepEqual(findSiblingMentions(text, ["notify"]), [{ name: "notify", strong: true }], "an early weak mention must not mask a later strong one");
});

// ---- loop hints and forge scope (user feedback round) ----

import { findLoopHints } from "../src/graph-model.mjs";

test("findLoopHints reads iteration phrases from the BODY, never the frontmatter, deduped and capped", () => {
  const md = '---\nname: x\ndescription: repeat daily\n---\nBuild it. Iterate until it renders right. Then loop over the pages. Iterate until it renders right.\n';
  assert.deepEqual(findLoopHints(md), [
    { hint: "Iterate until it renders right" },
    { hint: "loop over the pages" },
  ], "body phrases only, deduped ('Iterate until …' consumes its own 'until'); the frontmatter's 'repeat daily' must not read as a loop");
  assert.deepEqual(findLoopHints("no iteration here, plain prose."), []);
  assert.deepEqual(findLoopHints(null), []);
});

test("a loop hint is trimmed by whole clusters: a Prepend keeps the space it joined (issue #422)", () => {
  // U+0600 is a Prepend character: it joins the character AFTER it into one cluster, a space included. A
  // code-unit trim took that space out of the cluster and left the Prepend bare at the end of the hint.
  const prepend = String.fromCharCode(0x0600);
  assert.deepEqual(findLoopHints(`x until 1${prepend} `), [{ hint: `until 1${prepend} ` }]);
  assert.deepEqual(findLoopHints(`x until 1${prepend} y`), [{ hint: `until 1${prepend} y` }], "mid-hint it was always kept");
  // Whitespace that is a cluster of its own still goes, at the end and in a run.
  assert.deepEqual(findLoopHints("x until done   \n"), [{ hint: "until done" }]);
  assert.deepEqual(findLoopHints("x repeat  now \t"), [{ hint: "repeat  now" }]);
});

test("triggerCosts is a node FACT: the mapped typed cost rides its trigger node, absence is null (issue #175)", () => {
  const withCosts = buildGraphModel({
    ...CANNED(),
    triggerCosts: { "trigger:0": { cost: { usd: 4.05, class: "estimated", floor: false }, runs: 41 } },
  });
  assert.deepEqual(
    withCosts.nodes.find((n) => n.id === "trigger:0").cost,
    { usd: 4.05, class: "estimated", floor: false },
    "the typed dollar rides whole -- usd, class, floor -- so renderers keep the fmtCost discipline",
  );
  assert.equal(withCosts.nodes.find((n) => n.id === "trigger:1").cost, null, "no map entry, no claim");
  assert.equal(buildGraphModel(CANNED()).nodes.find((n) => n.id === "trigger:0").cost, null, "no map wired at all, same null");
  // Spend is a fact, not a flag or an edge: the closed vocabularies must not have grown for it.
  assert.deepEqual([...GRAPH_EDGE_KINDS], ["config", "declared", "observed", "potential", "cron-rearm"]);
  assert.ok(!GRAPH_FLAGS.includes("spend"), "no spend flag exists");
});

test("the one-shot facts ride the trigger node: once means ARMED, disarmed is the mark, no vocabulary grows (#231)", () => {
  // The triggerCosts precedent one test up, applied to the close-trigger state: a spent entry still
  // reaches the model (the display normalizer reads the raw file so the spent row stays visible),
  // and armed/spent must be two node FACTS a renderer can switch on -- never a new flag or kind.
  const inputs = CANNED();
  inputs.triggers.triggers.push(
    { type: "issue", index: 3, action: ["closed"], number: 40, once: true, flow: "deploy", forge: "github", packages: false },
    { type: "issue", index: 4, action: ["closed"], number: 41, once: true, disarmed: { at: "2026-08-20T09:00:00Z", jobId: "gh-77" }, flow: "deploy", forge: "github", packages: false },
  );
  const m = buildGraphModel(inputs);

  const armed = m.nodes.find((n) => n.id === "trigger:3");
  assert.equal(armed.once, true, "an armed one-shot says so");
  assert.equal(armed.disarmed, null, "and carries no mark");
  assert.equal(armed.label, "#40 action[closed]", "the armed label is the plain match vocabulary");

  const spent = m.nodes.find((n) => n.id === "trigger:4");
  assert.equal(spent.once, false, "once is true only while ARMED -- a spent one-shot will not fire once more");
  assert.deepEqual(spent.disarmed, { at: "2026-08-20T09:00:00Z", jobId: "gh-77" }, "the worker's mark rides verbatim");
  assert.equal(spent.label, "#41 action[closed] (spent)", "the shared label carries the spent marker");

  assert.equal(m.nodes.find((n) => n.id === "trigger:1").once, false, "a kind that cannot carry the fields reads false/null");
  assert.equal(m.nodes.find((n) => n.id === "trigger:1").disarmed, null);

  // The inverse of the cron-rearm self-edge: a one-shot never re-arms, so neither state draws one.
  assert.deepEqual(
    m.edges.filter((e) => e.from === e.to).map((e) => e.from).sort(),
    ["trigger:0", "trigger:2"],
    "self-edges stay the two crons' -- spent is a node fact, not topology",
  );

  // The #188 rule, restated as the negative claim: new truths are node facts, never new vocabulary.
  assert.deepEqual([...GRAPH_EDGE_KINDS], ["config", "declared", "observed", "potential", "cron-rearm"]);
  assert.ok(!GRAPH_FLAGS.includes("spent") && !GRAPH_FLAGS.includes("disarmed"), "no spent/disarmed flag exists");
  assert.ok(!GRAPH_NODE_KINDS.includes("spent"), "no spent node kind exists");
});

test("triggerMatchLabel marks a spent close rule on both close-capable kinds, and only there (#231)", () => {
  // One vocabulary for what a trigger is called (issue #175): this label feeds the graph chip AND
  // the cost tables, so the spent marker lands in both by construction.
  assert.equal(triggerMatchLabel({ type: "issue", action: ["closed"], number: 40 }), "#40 action[closed]");
  assert.equal(triggerMatchLabel({ type: "issue", action: ["closed"], number: 40, disarmed: { at: "t" } }), "#40 action[closed] (spent)");
  assert.equal(triggerMatchLabel({ type: "pull_request", action: ["close"] }), "action[close]");
  assert.equal(triggerMatchLabel({ type: "pull_request", action: ["close"], disarmed: { at: "t" } }), "action[close] (spent)");
  // Armed carries no marker: armed is the state every rule has always been in.
  assert.equal(triggerMatchLabel({ type: "issue", action: ["closed"], number: 40, once: true }), "#40 action[closed]");
});

test("skill nodes carry their loops, and forge groups carry their record-derived repos", () => {
  const inputs = CANNED();
  inputs.folderSkills["/srv/site"].skills[0].loops = [{ hint: "until the report renders right" }];
  inputs.forgeRepos = { github: ["acme/website"] };
  const m = buildGraphModel(inputs);
  assert.deepEqual(m.nodes.find((n) => n.id === "skill:folder:/srv/site:build-report").loops, [{ hint: "until the report renders right" }]);
  assert.deepEqual(m.folders.find((f) => f.key === "forge:github").repos, ["acme/website"], "the group says which repos it is ABOUT");
  assert.deepEqual(buildGraphModel(CANNED()).folders.find((f) => f.key === "forge:github").repos, [], "no records, no claim");
});

// ---- tier-aware config-edge resolution (issue #188: repo > injected > overlay > staged) ----

test("a cron flow that resolves only in its injected run.skillsDir lands its edge on the injected node, unflagged", () => {
  const inputs = CANNED();
  inputs.triggers.triggers.push({ type: "cron", index: 3, id: "inj", pattern: "0 7 * * *", folder: "/srv/site", flow: "tidy", model: null, packages: true, image: null, skillsDir: "/inj", instructions: false, resume: false });
  const m = buildGraphModel(inputs);
  const edge = m.edges.find((e) => e.kind === "config" && e.from === "trigger:3");
  assert.equal(edge.to, "injected:/inj:tidy", "the true node already exists; the edge lands on it instead of minting a red twin");
  assert.ok(!m.nodes.some((n) => n.id === "skill:folder:/srv/site:tidy"), "no second, dangling node is minted for the same name");
  assert.deepEqual(m.flags.filter((f) => f.nodeId === "trigger:3"), [], "a flow that runs fine carries no dangling flag");
});

test("repo wins: a flow present at HEAD AND in the injected dir resolves to the committed skill node", () => {
  const inputs = CANNED();
  inputs.injectedSkills["/inj"].skills.push({ name: "build-report", aiTrigger: false });
  inputs.triggers.triggers[0].skillsDir = "/inj";
  const m = buildGraphModel(inputs);
  const edge = m.edges.find((e) => e.kind === "config" && e.from === "trigger:0");
  assert.equal(edge.to, "skill:folder:/srv/site:build-report", "loader precedence is repo > injected; the edge says what the job actually loads");
});

test("a flow that resolves only in the overlay lands on its overlay node; every overlay skill enumerates", () => {
  const inputs = CANNED();
  inputs.overlaySkills = { skills: [{ name: "deleted-flow" }, { name: "unrelated" }], truncated: false, unreachable: null };
  const m = buildGraphModel(inputs);
  const edge = m.edges.find((e) => e.kind === "config" && e.from === "trigger:2");
  assert.equal(edge.to, "overlay:deleted-flow");
  assert.deepEqual(m.flags.filter((f) => f.nodeId === "trigger:2"), [], "resolved in a legal tier: not dangling");
  assert.ok(m.nodes.some((n) => n.id === "overlay:unrelated" && n.kind === "overlay"), "unreferenced overlay skills still enumerate, the injected-group precedent");
});

test("a flow that resolves only in a staged package lands on the FIRST manifest-order package's node", () => {
  const inputs = CANNED();
  inputs.stagedSkills = {
    skills: [
      { name: "deleted-flow", package: "@a/one", dir: "one" },
      { name: "deleted-flow", package: "@b/two", dir: "two" },
    ],
    unenumerable: [],
    truncated: false,
  };
  const m = buildGraphModel(inputs);
  const edge = m.edges.find((e) => e.kind === "config" && e.from === "trigger:2");
  assert.equal(edge.to, "staged:one:deleted-flow", "manifest order is loader order; the attribution matches doctor's staged probe");
  assert.equal(m.nodes.find((n) => n.id === "staged:one:deleted-flow").package, "@a/one");
  assert.ok(m.nodes.some((n) => n.id === "staged:two:deleted-flow" && n.kind === "staged"), "the shadowed twin still enumerates as its own node");
  assert.deepEqual(m.flags.filter((f) => f.nodeId === "trigger:2"), []);
});

test("run.packages: false withholds the staged tier as a KNOWN miss, and the red detail says so", () => {
  const inputs = CANNED();
  inputs.stagedSkills = { skills: [{ name: "deleted-flow", package: "@a/one", dir: "one" }], unenumerable: [], truncated: false };
  inputs.triggers.triggers[2].packages = false;
  const m = buildGraphModel(inputs);
  const flag = m.flags.find((f) => f.flag === "no-skill" && f.nodeId === "trigger:2");
  assert.ok(flag, "the job would not load the tier either: withheld is a known miss, so red stays honest");
  assert.ok(flag.detail.includes("withheld: run.packages false"), "the detail says why the staged tier could not have saved it");
  assert.equal(m.edges.find((e) => e.kind === "config" && e.from === "trigger:2").to, "skill:folder:/srv/site:deleted-flow");
});

test("a flow only a package this trigger leaves out holds: no edge to that package, a known miss, and the red detail says so", () => {
  const inputs = CANNED();
  inputs.stagedSkills = { skills: [{ name: "deleted-flow", package: "@a/one", dir: "one" }], unenumerable: [], truncated: false };
  const before = buildGraphModel(inputs);
  assert.equal(before.edges.find((e) => e.kind === "config" && e.from === "trigger:2").to, "staged:one:deleted-flow", "the premise: kept, it lands on the package");
  inputs.triggers.triggers[2].excludeExtensions = ["@a/one"];
  const m = buildGraphModel(inputs);
  const flag = m.flags.find((f) => f.flag === "no-skill" && f.nodeId === "trigger:2");
  assert.ok(flag, "the job would not load it, so it dangles, as doctor and the trigger's page say");
  assert.ok(flag.detail.includes("left out: run.excludeExtensions"), "and it says why a package holding the name did not save it");
  assert.equal(m.edges.find((e) => e.kind === "config" && e.from === "trigger:2").to, "skill:folder:/srv/site:deleted-flow");
  assert.ok(m.nodes.some((n) => n.id === "staged:one:deleted-flow" && n.kind === "staged"), "the package's skill still enumerates: it is the deployment's, and another trigger may keep it");
});

test("a flow two packages hold lands on the first this trigger keeps, and another trigger's list is not this one's", () => {
  const inputs = CANNED();
  inputs.stagedSkills = { skills: [{ name: "deleted-flow", package: "@a/one", dir: "one" }, { name: "deleted-flow", package: "@b/two", dir: "two" }], unenumerable: [], truncated: false };
  inputs.triggers.triggers[2].excludeExtensions = ["@a/one"];
  const m = buildGraphModel(inputs);
  assert.equal(m.edges.find((e) => e.kind === "config" && e.from === "trigger:2").to, "staged:two:deleted-flow");
  assert.deepEqual(m.flags.filter((f) => f.nodeId === "trigger:2"), []);
  inputs.triggers.triggers[2].excludeExtensions = ["@c/three"];
  assert.equal(buildGraphModel(inputs).edges.find((e) => e.kind === "config" && e.from === "trigger:2").to, "staged:one:deleted-flow", "a name that is no package's changes nothing");
});

test("a package with glob entries this trigger leaves out is no doubt, one it keeps still softens, and a cut list always does", () => {
  const softened = (stagedSkills, excludeExtensions) => {
    const inputs = CANNED();
    inputs.stagedSkills = stagedSkills;
    if (excludeExtensions) inputs.triggers.triggers[2].excludeExtensions = excludeExtensions;
    const m = buildGraphModel(inputs);
    return { soft: m.nodes.some((n) => n.kind === "skill-not-at-head" && n.name === "deleted-flow"), red: m.flags.some((f) => f.flag === "no-skill" && f.nodeId === "trigger:2") };
  };
  const globs = { skills: [], unenumerable: ["@glob/a", "@glob/b"], truncated: false };
  assert.deepEqual(softened(globs), { soft: true, red: false }, "the premise");
  assert.deepEqual(softened(globs, ["@glob/a"]), { soft: true, red: false }, "it keeps the other");
  assert.deepEqual(softened(globs, ["@glob/a", "@glob/b"]), { soft: false, red: true }, "what those globs might hold, its job does not load");
  assert.deepEqual(softened({ ...globs, unenumerable: [], truncated: true }, ["@glob/a"]), { soft: true, red: false }, "a cut list may hold a package it keeps");
});

test("tiers this session cannot check soften the claim: skill-not-at-head, no flag, tiers named", () => {
  const inputs = CANNED();
  // The deployment pointer cannot carry PI_GLOBAL_PI_DIR, so a wizard-launched session reads both
  // deployment-wide tiers as null -- unknown, never empty.
  delete inputs.overlaySkills;
  delete inputs.stagedSkills;
  const m = buildGraphModel(inputs);
  const node = m.nodes.find((n) => n.id === "skill:folder:/srv/site:deleted-flow");
  assert.equal(node.kind, "skill-not-at-head", "absent at HEAD is true; the missing styling is the lie");
  assert.deepEqual(node.tiersUnknown, ["overlay skills/", "staged packages"]);
  assert.deepEqual(m.flags.filter((f) => f.flag === "no-skill"), [], "no dangling flag can honestly attach when a tier went unchecked");
  assert.equal(m.edges.find((e) => e.kind === "config" && e.from === "trigger:2").to, node.id, "the config edge still draws, ALWAYS");
});

test("a pattern-manifest package makes a staged miss unknowable: softened, not red", () => {
  const inputs = CANNED();
  inputs.stagedSkills = { skills: [], unenumerable: ["@glob/pkg"], truncated: false };
  const m = buildGraphModel(inputs);
  const node = m.nodes.find((n) => n.id === "skill:folder:/srv/site:deleted-flow");
  assert.equal(node.kind, "skill-not-at-head");
  assert.deepEqual(node.tiersUnknown, ["staged packages"], "only the tier that could not be checked is named");
  assert.deepEqual(m.meta.stagedUnenumerable, ["@glob/pkg"]);
});

test("stop-at-unknown: a hit below an unknown higher tier stays soft -- the edge claims identity, not existence", () => {
  const inputs = CANNED();
  inputs.injectedSkills["/broken"] = { skills: [], truncated: false, unreachable: "unreadable" };
  inputs.overlaySkills = { skills: [{ name: "deleted-flow" }], truncated: false, unreachable: null };
  inputs.triggers.triggers[2].skillsDir = "/broken";
  const m = buildGraphModel(inputs);
  const node = m.nodes.find((n) => n.id === "skill:folder:/srv/site:deleted-flow");
  assert.equal(node.kind, "skill-not-at-head", "the unreadable injected dir may shadow the overlay hit; claiming the overlay node would be the wrong tick");
  assert.equal(m.edges.find((e) => e.kind === "config" && e.from === "trigger:2").to, node.id);
  assert.deepEqual(node.tiersUnknown, ["injected run.skillsDir"], "the tier that blocked the claim is the one named");
});

test("a truncated injected listing makes its miss unknowable: the name may sit past the cap", () => {
  const inputs = CANNED();
  inputs.injectedSkills["/inj"].truncated = true;
  inputs.triggers.triggers[2].skillsDir = "/inj";
  const m = buildGraphModel(inputs);
  const node = m.nodes.find((n) => n.id === "skill:folder:/srv/site:deleted-flow");
  assert.equal(node.kind, "skill-not-at-head");
  assert.deepEqual(node.tiersUnknown, ["injected run.skillsDir"]);
});

test("red and softened claimants share one node: softened kind wins in either arrival order, the red trigger keeps its flag", () => {
  const red = { type: "cron", index: 3, id: "red", pattern: "0 8 * * *", folder: "/srv/site", flow: "shared-gone", model: null, packages: true, image: null, skillsDir: null, instructions: false, resume: false };
  const soft = { type: "cron", index: 4, id: "soft", pattern: "0 9 * * *", folder: "/srv/site", flow: "shared-gone", model: null, packages: true, image: null, skillsDir: "/broken", instructions: false, resume: false };
  for (const pair of [[red, soft], [soft, red]]) {
    const inputs = CANNED();
    inputs.injectedSkills["/broken"] = { skills: [], truncated: false, unreachable: "unreadable" };
    inputs.triggers.triggers.push(...pair);
    const m = buildGraphModel(inputs);
    const node = m.nodes.find((n) => n.name === "shared-gone");
    assert.equal(node.kind, "skill-not-at-head", "red asserts definitively-nowhere, which the softened claimant's unknown tier refutes");
    assert.deepEqual(node.tiersUnknown, ["injected run.skillsDir"]);
    const noSkill = m.flags.filter((f) => f.flag === "no-skill").map((f) => f.nodeId);
    assert.ok(noSkill.includes("trigger:3"), "the red claimant's flag rides its own trigger node and survives the shared target");
    assert.ok(!noSkill.includes("trigger:4"), "the softened claimant is not dangling");
  }
});

test("a forge trigger's flow matching an overlay name still renders unverified: the remote repo may shadow it", () => {
  const inputs = CANNED();
  inputs.overlaySkills = { skills: [{ name: "triage" }], truncated: false, unreachable: null };
  const m = buildGraphModel(inputs);
  const node = m.nodes.find((n) => n.id === "skill:forge:github:triage");
  assert.equal(node.kind, "skill-unverified", "dim-with-no-claim stays the honest forge state; the repo tier outranks every checkable one");
  assert.equal(m.edges.find((e) => e.kind === "config" && e.from === "trigger:1").to, node.id);
});

test("charset-invalid short-circuits the ladder: no tier probe can launder an unmaterialisable name", () => {
  const inputs = CANNED();
  inputs.triggers.triggers.push({ type: "cron", index: 3, id: "bad", pattern: "0 5 * * *", folder: "/srv/site", flow: "Tidy/../up", model: null, packages: true, image: null, skillsDir: "/inj", instructions: false, resume: false });
  const m = buildGraphModel(inputs);
  assert.ok(m.flags.some((f) => f.flag === "charset-invalid" && f.nodeId === "trigger:3"));
  assert.ok(!m.nodes.some((n) => n.kind === "skill-not-at-head"), "no softened node for a name that can never materialise");
});

// Issue #1355: what a skill's steps use is the author's word; a name in the text of one that declares none is a guess.
const DECLARED = (over = {}) => {
  const m = CANNED();
  const [build] = m.folderSkills["/srv/site"].skills;
  build.steps = [{ id: "read", name: "Read" }, { id: "tell", name: "Tell", uses: "old-import" }, { id: "lint", name: "Lint", uses: "house-lint" }, { id: "again", name: "Again", uses: "old-import" }, { id: "gone", name: "Gone", uses: "nowhere" }];
  return { ...m, overlaySkills: { skills: [{ name: "house-lint" }], truncated: false, unreachable: null }, ...over };
};

test("a step's uses is a declared edge with its step, to the folder's own skill or the tier below it, and the skill's text then draws no guess (#1355)", () => {
  const m = buildGraphModel(DECLARED());
  const from = "skill:folder:/srv/site:build-report";
  assert.deepEqual(m.edges.filter((e) => e.kind === "declared"), [
    { from, to: "skill:folder:/srv/site:old-import", kind: "declared", label: "steps 2, 4" },
    { from, to: "overlay:house-lint", kind: "declared", label: "step 3" },
  ]);
  assert.deepEqual(m.edges.filter((e) => e.kind === "potential"), [], "its text names notify, and it has said what it calls");
  assert.equal(m.edges.filter((e) => e.kind === "observed").length, 1, "what the records hold is not the skill's to say");
  const node = m.nodes.find((n) => n.id === from);
  assert.deepEqual([node.steps, node.calls], [5, [{ name: "old-import", steps: [2, 4], found: true }, { name: "house-lint", steps: [3], found: true }, { name: "nowhere", steps: [5], found: false }]]);
  assert.equal(m.nodes.some((n) => n.name === "nowhere"), false, "a skill no tier here holds gets no node of its own");
  assert.equal(m.flags.some((f) => f.nodeId === "skill:folder:/srv/site:old-import" && f.flag === "orphan"), false, "a skill a step uses is reached");
  assert.ok(buildGraphModel(CANNED()).flags.some((f) => f.nodeId === "skill:folder:/srv/site:old-import" && f.flag === "orphan"), "and without that step it is not");
  // Steps that declare no call say so too: the skill calls nothing, whatever its text names.
  const quiet = CANNED();
  quiet.folderSkills["/srv/site"].skills[0].steps = [{ id: "read", name: "Read" }];
  assert.deepEqual(buildGraphModel(quiet).edges.filter((e) => ["declared", "potential"].includes(e.kind)), []);
  // A step names a skill by the name pi has for it, which is not its folder's where its file gives one, a nested file's too;
  // a file pi skips is nobody's call.
  const named = DECLARED();
  const skills = named.folderSkills["/srv/site"].skills;
  Object.assign(skills.find((s) => s.name === "old-import"), { loads: "importer" });
  Object.assign(skills.find((s) => s.name === "group/sub"), { loads: "nowhere", steps: [{ id: "a", name: "A", uses: "importer" }] });
  assert.deepEqual(buildGraphModel(named).edges.filter((e) => e.kind === "declared").map((e) => [e.from.split(":").at(-1), e.to.split(":").at(-1), e.label]), [["build-report", "house-lint", "step 3"], ["build-report", "group/sub", "step 5"], ["group/sub", "old-import", "step 1"]]);
  assert.equal(buildGraphModel(named).nodes.find((n) => n.id === from).calls[0].found, false, "old-import is no skill's name any more");
  // A list that does not read is no declaration (`readFolderSkills` gives none), so the guess stays.
  assert.equal(buildGraphModel(CANNED()).edges.filter((e) => e.kind === "potential").length, 1);
});

test("potential edges stay repo-only: a mention of an overlay-resolved name draws nothing", () => {
  const inputs = CANNED();
  inputs.overlaySkills = { skills: [{ name: "global-helper" }], truncated: false, unreachable: null };
  inputs.folderSkills["/srv/site"].skills[0].mentions.push({ name: "global-helper", strong: true });
  const m = buildGraphModel(inputs);
  assert.equal(m.edges.filter((e) => e.kind === "potential").length, 1, "only the committed sibling mention draws; the chain gate could never fire an overlay flow");
});

test("meta carries the tier honesty counters, and tier caps join the skills-truncation bit", () => {
  const inputs = CANNED();
  inputs.overlaySkills = { skills: [], truncated: false, unreachable: "unreadable" };
  inputs.stagedSkills = { skills: [], unenumerable: ["@b/two", "@a/one"], truncated: true };
  const m = buildGraphModel(inputs);
  assert.equal(m.meta.overlayUnreachable, true);
  assert.deepEqual(m.meta.stagedUnenumerable, ["@a/one", "@b/two"], "sorted for determinism");
  assert.equal(m.meta.truncated.skills, true);
  const base = buildGraphModel(CANNED());
  assert.equal(base.meta.overlayUnreachable, false);
  assert.deepEqual(base.meta.stagedUnenumerable, []);
});

test("junk tier inputs degrade to unknown-tier behaviour, never a throw", () => {
  const inputs = CANNED();
  inputs.overlaySkills = "x";
  inputs.stagedSkills = 42;
  const m = buildGraphModel(inputs);
  const node = m.nodes.find((n) => n.id === "skill:folder:/srv/site:deleted-flow");
  assert.equal(node.kind, "skill-not-at-head", "a malformed read proves nothing; only a well-formed result can produce a known miss");
});

test("the portfolio flag rides a trigger node as a strict boolean fact, and no vocabulary grows (#507)", () => {
  const inputs = CANNED();
  inputs.triggers.triggers[0] = { ...inputs.triggers.triggers[0], portfolio: true };
  inputs.triggers.triggers[2] = { ...inputs.triggers.triggers[2], portfolio: "yes" };
  const m = buildGraphModel(inputs);
  assert.equal(m.nodes.find((n) => n.id === "trigger:0").portfolio, true);
  assert.equal(m.nodes.find((n) => n.id === "trigger:1").portfolio, false, "a kind that cannot carry it reads false");
  assert.equal(m.nodes.find((n) => n.id === "trigger:2").portfolio, false, "a non-boolean is no flag");
  assert.deepEqual([...GRAPH_EDGE_KINDS], ["config", "declared", "observed", "potential", "cron-rearm"]);
  assert.ok(!GRAPH_FLAGS.includes("portfolio"), "no portfolio flag exists");
  assert.ok(!GRAPH_NODE_KINDS.includes("portfolio"), "no portfolio node kind exists");
  const plain = buildGraphModel(CANNED());
  assert.deepEqual(m.edges, plain.edges, "the flag draws no edge");
});

test("a loop hint cut out of a skill's own text never ends on half a character (#418)", () => {
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
  // A loop hint is cut by the phrase scan's own `{0,60}`, which counts code units, so
  // a hint of emoji ended on half of one before the page ever saw it.
  for (let k = 40; k <= 60; k++) {
    for (const { hint } of findLoopHints("until " + "\u{1f600}".repeat(k))) assert.doesNotMatch(hint, lone, `a hint of ${k} emoji`);
  }
  // The half goes before the trim, or a hint cut just after a space keeps the space.
  assert.deepEqual(findLoopHints("until " + "\u{1f600}".repeat(28) + "x \u{1f600}\u{1f600}"), [{ hint: "until " + "\u{1f600}".repeat(28) + "x" }]);
  // And one cut inside a family keeps no joiner at its end.
  const hints = findLoopHints("until " + "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}".repeat(10) + " done");
  assert.ok(hints.length === 1 && !/\u200d$/u.test(hints[0].hint), JSON.stringify(hints));
});

test("a frontmatter value is cut between clusters at its cap, never in a family (#418)", () => {
  const family = "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}";
  const meta = parseSkillMeta(`---\nname: x\ndescription: d${family.repeat(20)}\n---\nbody`);
  assert.equal(meta.description, "d" + family.repeat(14) + "\u2026");
});
