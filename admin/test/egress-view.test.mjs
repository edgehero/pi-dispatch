import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { readTriggers } from "../src/read-model.mjs";
import { stateOf } from "../src/console/live.mjs";
import { RECORDED_WORDS, REFUSED_KEEP_MS, everyoneListsOf, listsOf, makeRefusedRead, recordedOf, refusedCountsOf, refusedFloorOf, refusedFor, refusedSites } from "../src/egress-view.mjs";
import { hostReasonWords } from "../src/console/host-actions.mjs";
import { egressNamesOf } from "../src/egress-plans.mjs";
import { wideningFieldRefusal } from "../src/write-plans.mjs";
import { automationMark } from "@edgehero/pi-dispatch/trigger-identity";
import { SETUP_REASONS } from "@edgehero/pi-dispatch/setup-contract";

// Issue #1416 (REQ-EGRESS-ALLOWLIST): who reads what the egress proxies refused, and what a tool may never set.

const TRIAGE = { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "triage" } };
const AUTO = { mark: automationMark(TRIAGE), type: "label", flow: "triage" };
const row = (host, over = {}) => ({ id: "a".repeat(16), host, hidden: false, reason: "unlisted", project: "web", automation: AUTO, count: 9, runs: 3, first: 1, last: 2, lastRun: "local-1", ...over });
const ENTRIES = [TRIAGE];
const GOT = { rows: [row("pkg.example.com"), row("bad.example.com", { reason: "blocked-project" }), row("pkg.example.com", { automation: { id: "nightly", flow: "tidy" }, runs: 1 })], more: 4, untied: 2, total: 31 };

test("an operator reads hosts with an Allow each; every other role reads four numbers and no host", () => {
  const counts = { read: "whole", recorded: "unknown", requests: 33, hosts: 2, suggested: 1 };
  for (const role of ["viewer", "agent", undefined, null, "operator "]) {
    const got = refusedFor(role, GOT, { entries: ENTRIES });
    assert.deepEqual(got, { counts }, String(role));
    assert.doesNotMatch(JSON.stringify(got), /example/);
  }
  const twice = { ...GOT, rows: [row("pkg.example.com"), row("pkg.example.com", { project: "api" })] };
  assert.equal(refusedFor("viewer", twice, { entries: ENTRIES }).counts.suggested, 1, "one host two automations were refused at is one host");
  const op = refusedFor("operator", GOT, { entries: ENTRIES });
  assert.deepEqual(op.counts, counts);
  assert.equal(op.rows.length, 3);
  assert.deepEqual([op.rows[0].allow.level, op.rows[0].allow.index, op.rows[0].allow.names], ["automation", 0, ["pkg.example.com"]]);
  assert.equal(op.rows[1].allow, null, "a block is no allow's to open");
  assert.equal(op.rows[2].allow, null, "its automation is no longer in the file");
  assert.deepEqual(op.suggestions.map((s) => s.host), ["pkg.example.com"]);
  assert.deepEqual([op.more, op.untied], [4, 2]);
  assert.deepEqual(refusedFor("operator", { unreachable: true }), { counts: { read: "unreadable", recorded: "unknown", requests: null, hosts: null, suggested: null } });
});

test("a row offers no Allow for a hidden host, another port, or another automation at its place, and proposes no host a list has by now", () => {
  const of = (r, ctx = { entries: ENTRIES }) => refusedFor("operator", { rows: [r], more: 0, untied: 0, total: 9 }, ctx);
  assert.equal(of(row("[secret].example.com", { hidden: true })).rows[0].allow, null);
  assert.equal(of(row("pkg.example.com", { reason: "port" })).rows[0].allow, null);
  assert.equal(of(row("10.0.0.7")).rows[0].allow, null, "an address is no name a list takes");
  assert.equal(of(row("pkg.example.com"), { entries: [{ ...ENTRIES[0], run: { ...ENTRIES[0].run, flow: "other" } }] }).rows[0].allow, null);
  assert.equal(of(row("pkg.example.com", { runs: 2 })).suggestions.length, 0, "two runs are no pattern");
  const now = { entries: [{ ...ENTRIES[0], run: { ...ENTRIES[0].run, egress: { allow: [".example.com"] } } }] };
  assert.deepEqual([of(row("pkg.example.com"), now).rows[0].listedSince, of(row("pkg.example.com"), now).suggestions.length], [true, 0]);
  for (const egress of [{ allow: ["pkg.example.com"] }, { block: [".example.com"] }]) assert.equal(of(row("pkg.example.com"), { entries: ENTRIES, projects: [{ id: "web", egress }] }).suggestions.length, 0);
});

test("a refusal stays with its own automation when the rows move, and one that does not say for certain which it was is offered for nobody's list (#1416)", () => {
  const first = { name: "First", on: { type: "label", any: ["one"] }, run: { kind: "github", flow: "triage" } }, second = { ...first, name: "Second", on: { type: "label", any: ["two"] } };
  const of = (automation, entries) => { const got = refusedFor("operator", { rows: [row("pkg.example.com", { automation })], more: 0, untied: 0, total: 9 }, { entries, projects: [{ id: "web" }] }); return [got.rows[0].of, got.rows[0].index, got.rows[0].allowFor, got.suggestions.length]; };
  const mine = { mark: automationMark(first), type: "label", flow: "triage" };
  const all = ["project", "automation", "everyone"], rest = ["project", "everyone"];
  assert.deepEqual(of(mine, [first, second]), ["here", 0, all, 1]);
  assert.deepEqual(of(mine, [second, first]), ["here", 1, all, 1], "it goes where its row goes");
  assert.deepEqual(of(mine, [second]), ["gone", null, rest, 0], "the one in its place is not it");
  assert.deepEqual(of(mine, [{ ...first, run: { ...first.run, maxCostUsd: 3, egress: { allow: ["else.example.com"] } } }]), ["here", 0, all, 1], "a cap or a list is not another automation");
  assert.deepEqual(of(mine, [first, { ...first }]), ["unsure", null, rest, 0], "two that nothing tells apart");
  // A row from before the mark, and one whose job two rows fitted: its place says nothing once rows can have moved.
  assert.deepEqual(of({ index: 0, type: "label", flow: "triage" }, [first, second]), ["unsure", null, rest, 0]);
  const nightly = { on: { type: "cron", id: "nightly", cron: "0 3 * * *" }, run: { kind: "local", flow: "tidy" } };
  assert.deepEqual(of({ id: "nightly", flow: "tidy" }, [first, nightly]), ["here", 1, all, 1]);
  assert.deepEqual(of({ id: "nightly", flow: "tidy" }, [first]), ["gone", null, rest, 0]);
  assert.deepEqual(of(null, [first]), ["none", null, rest, 0]);
});

test("a row says since when a list has its host, a block before an allow, and for whom an Allow or a Block could still do something (#1416)", () => {
  const everyone = { allow: [".cdn.example"], block: ["bad.example"] }, projects = [{ id: "web", egress: { allow: ["own.example"], block: [".shut.example"] } }];
  const entries = [{ ...ENTRIES[0], run: { ...ENTRIES[0].run, egress: { allow: ["mine.example", "a.shut.example"] } } }];
  const of = (r) => refusedFor("operator", { rows: [r], more: 0, untied: 0, total: 9 }, { entries, projects, everyone }).rows[0];
  const all = ["project", "automation", "everyone"], shut = ["project", "everyone"];
  for (const [r, since, allowFor, blockFor] of [
    [row("new.example"), null, all, shut], [row("a.cdn.example"), "allowed", [], shut], [row("own.example"), "allowed", [], shut], [row("mine.example"), "allowed", [], shut],
    [row("bad.example"), "blocked", [], []], [row("a.shut.example"), "blocked", [], []],
    [row("new.example", { reason: "blocked-project" }), null, [], []], [row("new.example", { reason: "port" }), null, [], shut],
    [row("new.example", { automation: null }), null, shut, shut], [row("new.example", { project: null }), null, ["automation", "everyone"], ["everyone"]], [row("new.example", { project: "gone", automation: { id: "gone" } }), null, ["everyone"], ["everyone"]],
    [row("[redacted].bad.example", { hidden: true }), null, [], []], [row("10.0.0.7"), null, [], []],
  ]) { const got = of(r); assert.deepEqual([got.since, got.allowFor, got.blockFor, got.listedSince], [since, allowFor, blockFor, since !== null], `${r.host} ${r.reason}`); }
  // A file that was not read is not an empty one.
  for (const over of [{ entries: null }, { projects: null }, { everyone: { allow: null, block: [] } }, { everyone: { allow: [], block: null } }, { everyone: null }]) assert.equal(refusedFor("operator", GOT, { entries: ENTRIES, ...over }).suggestions, null, JSON.stringify(over));
  assert.deepEqual([refusedFloorOf(GOT), refusedFloorOf({ more: 0, untied: 1 }), refusedFloorOf({ more: 0, untied: 0 })], [{ requests: true, hosts: true }, { requests: false, hosts: true }, { requests: false, hosts: false }]);
});

test("a site on no list is open where its project reaches any site and every machine said its proxies can give that (#1876)", () => {
  const entries = ENTRIES, everyone = { allow: [], block: [] };
  const since = (machines, project = { id: "web", anySite: {} }, over = {}) => refusedFor("operator", { rows: [row("new.example", over)], more: 0, untied: 0, total: 1 }, { entries, projects: [project], everyone, machines }).rows[0].since;
  const on = (able, runtime = "docker") => ({ egressLists: [{ runtime, word: "held" }], egressAnySite: [{ runtime, able }] });
  assert.equal(since([on(true)]), "allowed");
  assert.equal(since([on(true), { egressLists: [] }]), "allowed", "one with no policy holds nothing");
  for (const [why, machines] of [["an older proxy", [on(true), on(false)]], ["one that does not say", [on(true), { egressLists: on(true).egressLists, egressAnySite: null }]], ["a worker from before", [{}]], ["OpenShell", [on(true), { egressLists: [{ runtime: "openshell", word: "held" }], egressAnySite: null }]], ["none could be read", null], ["none is there", []]]) assert.equal(since(machines), null, why);
  assert.equal(since([on(true)], { id: "web" }), null, "the switch is off");
  assert.equal(since([on(true)], undefined, { reason: "port" }), null, "and no switch opens a port");
});

test("one line a site: what is still closed first, what a request waits for before what most runs missed, and the one to open it for (#1875)", () => {
  const entries = ENTRIES, projects = [{ id: "web", egress: { allow: ["own.example"], block: [] } }], everyone = { allow: [], block: ["bad.example"] };
  const sites = (rows, waits) => refusedSites(refusedFor("operator", { rows, more: 0, untied: 0, total: 9 }, { entries, projects, everyone }).rows, waits);
  const got = sites([
    row("often.example", { runs: 12 }), row("seldom.example", { runs: 1, count: 900 }), row("waited.example", { runs: 1 }), row("bad.example", { runs: 30 }), row("own.example", { runs: 40 }),
    // Open for one project by now and shut for another: still closed, for that other.
    row("own.example", { runs: 2, project: null }),
    // One run that met two rules is one run.
    row("twice.example", { runs: 3 }), row("twice.example", { runs: 2, reason: "port" }),
  ], [{ host: "waited.example", title: "A" }, { host: "bad.example", title: "B" }]);
  assert.deepEqual(got.map((s) => [s.host, s.state, s.runs, s.waits.length]), [
    ["waited.example", "closed", 1, 1], ["often.example", "closed", 12, 0], ["twice.example", "closed", 3, 0], ["own.example", "closed", 2, 0], ["seldom.example", "closed", 1, 0], ["bad.example", "blocked", 30, 0],
  ]);
  assert.equal(got.find((s) => s.host === "own.example").top.project, null, "the one it is still shut to");
  assert.equal(got.find((s) => s.host === "twice.example").top.reason, "unlisted", "the one an Allow helps");
  // Two projects missed it, and the request is of the one that missed it less: the line, and the list its Allow opens, are that one's.
  const two = [row("waited.example", { project: "web", runs: 1 }), row("waited.example", { project: "api", runs: 9 })];
  const mine = sites(two, [{ host: "waited.example", title: "A", project: "web" }])[0];
  assert.deepEqual([mine.top.project, mine.runs, mine.waits.length], ["web", 10, 1]);
  const gone = sites(two, [{ host: "waited.example", title: "A", project: "docs" }])[0];
  assert.deepEqual([gone.top.project, gone.waits.length], ["api", 0], "one whose project missed nothing here is not said beside another's Allow");
  assert.deepEqual(sites(two, [{ host: "waited.example", title: "desk", project: null }])[0].waits.length, 0, "whose project is not known is not said beside either's Allow");
  assert.equal(sites(two.slice(1), [{ host: "waited.example", title: "desk", project: null }])[0].waits.length, 1, "with one shut out it can only be that one");
  assert.deepEqual(sites([row("own.example")]).map((s) => s.state), ["open"]);
  assert.deepEqual(sites([row("own.example", { reason: "port" })]).map((s) => s.state), ["closed"], "no list opens a port");
});

test("everyone's lists are this folder's two files, and one that cannot be read is null: no blocklist blocks nothing, no allowlist is not nothing allowed (#1416)", () => {
  const files = (over) => ({ readFileSync: (path) => { const got = over[path.split("/").at(-1)]; if (typeof got === "string") return got; throw Object.assign(new Error("no"), { code: got?.code ?? "ENOENT" }); } });
  assert.deepEqual(everyoneListsOf({ dir: "/d", fs: files({ "egress-allowlist.conf": "# a note\napi.example.com\n\n.b.example.com\n", "egress-blocklist.conf": "x.example.com\n" }) }), { allow: ["api.example.com", ".b.example.com"], block: ["x.example.com"] });
  assert.deepEqual(everyoneListsOf({ dir: "/d", fs: files({}) }), { allow: null, block: [] });
  assert.deepEqual(everyoneListsOf({ dir: "/d", fs: files({ "egress-allowlist.conf": "a.example.com\n", "egress-blocklist.conf": { code: "EACCES" } }) }), { allow: ["a.example.com"], block: null });
  for (const dir of [null, "", undefined]) assert.deepEqual(everyoneListsOf({ dir }), { allow: null, block: null });
  const lists = listsOf({ everyone: { allow: [], block: [] }, projects: null, entries: [{ on: { type: "label" }, run: { flow: "fix", egress: { allow: ["a.example.com", 7] } } }] });
  assert.equal(lists.projects, null);
  assert.deepEqual(lists.automations.map(({ pageDigest: _d, ...a }) => a), [{ index: 0, heldTo: null, type: "label", flow: "fix", allow: ["a.example.com"] }]);
});

test("beside a 0 stands whether the proxies record what they refuse, a closed word, from what each machine says of its own", () => {
  const of = (...hosts) => recordedOf(hosts.map((words) => ({ egressLists: words === null ? null : words.map(([runtime, word]) => ({ runtime, word })) })));
  const [on, old, silent] = [["docker", "held"], ["podman", "rules"], ["docker", "unread"]];
  assert.equal(of([on]), "all");
  for (const word of ["blocklist", "stale", "helper"]) assert.equal(of([["docker", word]]), "all", `${word}: its rules are read, and its log is written`);
  assert.equal(of([old]), "none");
  assert.equal(of([["docker", "not-loaded"]], [["openshell", "held"]]), "none", "nothing here reads what OpenShell refuses");
  assert.equal(of([on, old]), "some");
  assert.equal(of([on], null), "some");
  assert.equal(of([old], [silent]), "unknown");
  assert.equal(of(null), "unknown");
  assert.equal(of([["docker", "unreadable"]]), "unknown");
  assert.equal(of([]), "off", "no policy, so nothing is refused");
  assert.equal(of(), "unknown");
  assert.equal(recordedOf(null), "unknown");
  assert.equal(refusedCountsOf({ rows: [], total: 0, untied: 0 }, [{ egressLists: [{ runtime: "docker", word: "rules" }] }]).recorded, "none");
  for (const role of ["viewer", "agent"]) assert.equal(stateOf({ refusedHosts: { read: "whole", recorded: "evil.example" } }, role).refusedHosts.recorded, "unknown");
  assert.deepEqual(RECORDED_WORDS, ["all", "some", "none", "off", "unknown"]);
});

test("the read is kept ten seconds, a failed one too, and never throws", async () => {
  let t = 100_000;
  let reads = 0;
  const read = makeRefusedRead({ redis: {}, now: () => t, read: async () => { reads += 1; if (reads === 2) throw new Error("down at 10.0.0.1"); return GOT; } });
  await Promise.all([read(), read()]);
  t += REFUSED_KEEP_MS - 1;
  assert.equal((await read()).total, 31);
  assert.equal(reads, 1);
  t += 1;
  assert.deepEqual(await read(), { unreachable: true });
});

test("/api/state and an agent's pages carry the numbers alone, whatever the block holds", () => {
  const block = { ...refusedCountsOf(GOT, [{ egressLists: [{ runtime: "docker", word: "held" }] }]), rows: GOT.rows, hosts: 2 };
  for (const role of ["operator", "viewer", "agent"]) {
    const state = stateOf({ refusedHosts: block }, role);
    assert.deepEqual(state.refusedHosts, { read: "whole", recorded: "all", requests: 33, hosts: 2, suggested: 1 }, role);
    assert.doesNotMatch(JSON.stringify(state), /example/);
    assert.deepEqual(stateOf({}, role).refusedHosts, { read: "unreadable", recorded: "unknown", requests: null, hosts: null, suggested: null }, role);
  }
  const agent = agentReadProjection({ refusedHosts: block, projects: { projects: [{ id: "web", egress: { allow: ["pkg.example.com"], block: ["ads.example.com", "x.example.com"] } }] } });
  assert.deepEqual(agent.refusedHosts, { read: "whole", recorded: "all", requests: 33, hosts: 2, suggested: 1 });
  assert.deepEqual(agent.projects.projects[0].egress, { allow: 1, block: 2 });
  assert.doesNotMatch(JSON.stringify(agent), /example/);
});

test("an automation's row says how many hosts of its own it allows, for every role, and no name", () => {
  const text = JSON.stringify({ version: 24, triggers: [{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", egress: { allow: ["a.example.com", ".b.example.com"] } } }] });
  const [row] = readTriggers({ triggersPath: "/t/triggers.json", fs: { ...nodeFs, readFileSync: () => text } }).triggers;
  assert.deepEqual(row.egress, { allow: 2 });
  assert.deepEqual(agentReadProjection({ triggers: { triggers: [row] } }).triggers.triggers[0].egress, { allow: 2, block: 0 });
});

test("no tool call carries an egress list, its near misses refused at any depth", () => {
  for (const params of [{ egress: { allow: ["a.example.com"] } }, { run: { egress: { allow: ["a.example.com"] } } }, { a: { b: [{ Egress: {} }] } }, { run: { egress_allow: [] } }]) {
    assert.match(wideningFieldRefusal(params, "dispatch_trigger_add") ?? "", /cannot set egress .* a person's to say/, JSON.stringify(params));
  }
  assert.equal(wideningFieldRefusal({ run: { flow: "triage" } }, "dispatch_trigger_add"), null);
});

test("every way a machine refuses a change of everyone's lists has words of its own", () => {
  const own = SETUP_REASONS.filter((reason) => ["egress-lists-unheld", "egress-mount-stale", "egress-rules-refused", "egress-file-unwritable", "egress-reload-failed"].includes(reason));
  assert.equal(own.length, 5);
  for (const reason of [...own, "egress-off", "unsupported", "invalid-request", "plan-stale", "setup-busy", "host-did-not-answer", "unavailable"]) {
    const words = hostReasonWords(reason, { host: "mini1", op: "egress-lists" });
    assert.doesNotMatch(words, /answered/, reason);
    assert.match(words, /[Nn]othing was|were not changed|not written|as it was|before you try again|does not hold there yet|no list to change|Preview it again/, `${reason}: ${words}`);
  }
  assert.deepEqual(egressNamesOf(" A.example.com,a.example.com\n.b.example.com ", "allow"), { names: ["a.example.com", ".b.example.com"] });
});
