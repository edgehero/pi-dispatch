import assert from "node:assert/strict";
import { test } from "node:test";
import { loadWatchData, parseWatchQuery, publicBoardSummary, watchFinding, watchBoard, watchBoardRest, modelsParts, getWatchTrace, sourceSummaries, cooldownLeft, cooldownsText, decisionTotals, takesText, RULE_COUNTS_READ, TODAY_READ, WATCH_WORDS, FINDINGS_SHOWN } from "../src/console/watch.mjs";
import { todayOf, watchFound, watchRest, watchRulesCalm, watchToday } from "../src/console/panels/watch-calm.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { parsePageQuery, loadPageData, PAGES } from "../src/console/pages.mjs";
import { lookupRoute } from "../src/console/server.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import { WATCH_SOURCE_MAX_PER_DAY } from "@edgehero/pi-dispatch/watch-contract";
import { html } from "../src/console/html.mjs";

/** Whether a page says `text`, as the `html` template escapes it. */
const says = (out, text) => String(out).includes(String(html`${text}`));

const words = (markup) => cardText(String(markup)).replace(/\s+/g, " ").trim();

const PRIVATE = "PRIVATE-WATCH-SAMPLE-6c20<script>alert(1)</script>";
const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
const H = 3_600_000;
const FP = "b".repeat(64);
const board = { version: 2, frozen: false, blocks: [{ type: "number", value: 37, title: PRIVATE, traceId: "q1" }, { type: "note", text: PRIVATE, traceId: "q2" }], versions: [{ version: 1, blocks: [] }, { version: 2, blocks: [] }] };
const store = (calls = []) => ({
  async listRules() { return [{ id: "shop", index: 2, source: "alerts", fingerprint: ["service"], mode: "investigate", flow: "triage", maxPerDay: 4, cooldownMs: 6 * H, issue: { kind: "github", repo: "acme/shop", closeAfter: "6h", closeAfterMs: 6 * H } }]; },
  async listFindings(rule) { calls.push(["findings", rule]); return [{ id: "f1", ruleId: "shop", source: "alerts", fingerprint: FP, count: 37, severity: "error", status: "issue", createdAt: NOW - H, dueAt: NOW - H }]; },
  async readBoard(rule) { calls.push(["board", rule]); return board; },
  async readFinding(id, opts) { calls.push(["finding", id, opts]); return opts.private ? { id, ruleId: "shop", source: "alerts", fingerprint: FP, fields: { service: PRIVATE }, samples: [PRIVATE] } : { id, ruleId: "shop", source: "alerts", fingerprint: FP }; },
  async readTrace(id, opts) { calls.push(["trace", id, opts]); return [{ kind: "decide", option: "investigate", state: PRIVATE }]; },
  async ruleCounts(source, rule) { calls.push(["counts", source, rule]); return { today: 3, cooling: 2, coolingUntil: NOW + 5 * H + 48 * 60_000 }; },
  async readIssue(ask) { calls.push(["issue", ask]); return { state: "mapped", issueId: "91", closeAfterMs: 6 * H, lastEventAt: NOW - 12 * 60_000 }; },
});

function view(data, role = "viewer", readOnly = false, query = { rule: "shop", finding: "f1" }) { return { query, role, readOnly, now: NOW, env: {}, data: { watch: data, now: NOW } }; }
const rule = (over = {}) => ({ id: "shop", index: 2, source: "alerts", mode: "investigate", flow: "triage", maxPerDay: 4, cooldownMs: 6 * H, summary: {}, ...over });

test("watch queries refuse unknown, duplicate, malformed and missing identifiers before reads", () => {
  for (const query of ["rule=shop&rule=shop", "rule=../secret", "rule=shop&sample=private"]) assert.ok(parseWatchQuery(new URLSearchParams(query)).refusal);
  assert.ok(parseWatchQuery(new URLSearchParams(), { board: true }).refusal);
  assert.deepEqual(parsePageQuery("watch-board", "rule=shop&finding=f1").query, { rule: "shop", finding: "f1" });
  assert.equal(PAGES.watch.auth, "viewer");
  assert.equal(PAGES["watch-board"].live, false, "private evidence is never placed in shared live panels");
});

test("shared page loading asks only for public finding and trace projections", async () => {
  const calls = [];
  const data = await loadPageData("watch-board", { rule: "shop", finding: "f1" }, { watch: store(calls), now: () => 100 });
  assert.deepEqual(calls.filter((c) => c[0] === "finding" || c[0] === "trace"), [["finding", "f1", { private: false }], ["trace", "f1", { private: false }]]);
  for (const role of ["viewer", "operator"]) {
    const out = [watchFinding, watchBoard, watchBoardRest].map((panel) => String(panel(view(data.watch, role)))).join("");
    assert.ok(!out.includes("PRIVATE-WATCH"), "a shared/public load contains no private board content");
    assert.ok(!out.includes("<script>"), "agent text is escaped");
    assert.equal(out.includes("/api/watch-trace"), role === "operator");
  }
  assert.deepEqual(publicBoardSummary(board), { version: 2, frozen: false, blockCount: 2, proposalCount: 0, versionCount: 2 });
});

test("unavailable is explicit, by its cause; no watch at all differs from a watch with no finding; every collector string is escaped", async () => {
  assert.equal((await loadWatchData(null, {})).unavailable, true);
  assert.equal((await loadWatchData({ listRules() { throw Error(PRIVATE); } }, {})).unavailable, true);
  assert.match(String(watchToday(view({ unavailable: true }))), new RegExp(WATCH_WORDS.storeTitle));
  assert.match(String(watchToday(view({ unavailable: true, triggersFile: "does not load" }))), new RegExp(WATCH_WORDS.fileTitle));
  for (const panel of [watchFound, watchRulesCalm]) assert.equal(panel(view({ unavailable: true })), null, "the page says it once");
  const none = String(watchToday(view({ rules: [], sources: [], findings: [] })));
  assert.ok(none.includes(WATCH_WORDS.noneTitle) && !none.includes("Add a source"), "a viewer is offered no form");
  const first = String(watchFound(view({ rules: [rule()], sources: [{ id: "alerts", verify: "hmac-sha256" }], findings: [], selectedRule: "shop", counts: {} })));
  assert.match(first, /Nothing yet\. A finding is kept 7 days\./);
  const out = String(watchRulesCalm(view({ rules: [rule({ source: PRIVATE })], sources: [], findings: [], selectedRule: "shop", counts: {} })));
  assert.ok(out.includes("&lt;script&gt;"));
  assert.ok(!out.includes("<script>"));
});

test("private evidence route is operator-only and never echoes backend error text", async () => {
  assert.equal(lookupRoute("GET", "/api/watch-trace").route.auth, "operator");
  const calls = [];
  let response;
  const ctx = { searchParams: new URLSearchParams("finding=f1"), deps: { pageDeps: { watch: store(calls) } }, json(status, body) { response = { status, body }; } };
  await getWatchTrace(ctx);
  assert.equal(response.status, 200);
  assert.equal(response.body.finding.samples[0], PRIVATE);
  assert.deepEqual(calls, [["finding", "f1", { private: true }], ["trace", "f1", { private: true }]]);
  ctx.deps.pageDeps.watch.readFinding = () => { throw Error(PRIVATE); };
  await getWatchTrace(ctx);
  assert.equal(response.status, 503);
  assert.ok(!JSON.stringify(response).includes("PRIVATE-WATCH"));
});

test("board controls are operator-only and absent on a read-only console", () => {
  for (const [role, readOnly, present] of [["operator", false, true], ["operator", true, false], ["viewer", false, false]]) {
    const out = String(watchBoard(view({ board, rules: [rule()] }, role, readOnly)));
    assert.equal(out.includes('data-action="board-freeze"'), present);
    assert.equal(out.includes('data-action="board-clear"'), present);
    assert.equal(out.includes('data-action="board-revert"'), present);
  }
  const frozen = String(watchBoard(view({ board: { ...board, frozen: true, proposals: [{ id: "p1", blocks: [] }] }, rules: [rule()] }, "operator")));
  assert.ok(frozen.includes('data-action="board-unfreeze"') && !frozen.includes('data-action="board-adopt"'), "a frozen board offers Unfreeze in Freeze's place, and no adoption");
  assert.ok(frozen.includes(WATCH_WORDS.frozen));
});

test("board actions compare the version before preview, say the card's words, and go back the way the board can (issue #1359)", async () => {
  const calls = [];
  const watch = { async readBoard() { return board; }, async mutateBoard(...args) { calls.push(args); return { ok: false, reason: "board-conflict" }; } };
  const ctx = { a: { watch } };
  const action = actionNamed("board-revert");
  const stale = await action.preview({ rule: "shop", expectedVersion: 1, version: 1 }, ctx);
  assert.equal(stale.status, 409);
  assert.equal(stale.refusal, "the board is at version 2 now, and this preview was of version 1. Look at it again. Nothing was changed");
  const missing = await action.preview({ rule: "shop", expectedVersion: 2, version: 9 }, ctx);
  assert.equal(missing.status, 404);
  const plan = await action.preview({ rule: "shop", expectedVersion: 2, version: 1 }, ctx);
  assert.equal(plan.target, "shop");
  assert.deepEqual(plan.summary, ["Go back to version 1 of shop's board", "Replaces the 2 blocks with version 1's 0. The board goes from version 2 to 3", "Version 2 is kept, as the last 20 are, so you can go back to it", "Audited as board-revert, before it changes"]);
  assert.deepEqual(plan.plan.inverse, { action: "board-revert", body: { rule: "shop", expectedVersion: 3, version: 2 } }, "its Undo goes back to the version it replaced");
  assert.equal(plan.plan.undo, "Back to version 2");
  const result = await action.apply({ payload: plan.payload }, ctx);
  assert.deepEqual(calls, [["shop", { action: "revert", version: 1 }, 2]]);
  assert.equal(result.invalid, "the board changed since this preview of version 2. Look at it again. Nothing was changed", "a race lost at the Confirm says so in words, never its reason code");
  assert.equal(action.danger, true);
  const first = { version: 0, frozen: false, blocks: [], versions: [], proposals: [] };
  const fresh = await actionNamed("board-freeze").preview({ rule: "shop", expectedVersion: 0 }, { a: { watch: { readBoard: async () => first } } });
  assert.deepEqual(fresh.plan.inverse, { action: "board-unfreeze", body: { rule: "shop", expectedVersion: 1 } });
  const cleared = await actionNamed("board-clear").preview({ rule: "shop", expectedVersion: 0 }, { a: { watch: { readBoard: async () => first } } });
  assert.equal(cleared.plan.inverse, null, "the board kept no version 0, so there is none to go back to");
  assert.match(cleared.plan.undo, /no version before this one/);
});

test("adoption previews the proposal's blocks escaped, refuses frozen or missing proposals and preserves atomic version", async () => {
  const proposal = { id: "p1", runId: "f1abcdef99f1abcdef99", blocks: [{ type: "number", value: 37, title: PRIVATE, traceId: "q1" }] };
  const b = { ...board, proposals: [proposal] };
  const calls = [];
  const ctx = { a: { watch: { readBoard: async () => b, mutateBoard: async (...args) => (calls.push(args), { ok: true }) } } };
  const action = actionNamed("board-adopt");
  assert.equal(action.danger, false);
  const plan = await action.preview({ rule: "shop", expectedVersion: 2, proposalId: "p1" }, ctx);
  assert.equal(plan.summary[0], "Adopt the proposal of f1abcdef on shop's board");
  assert.equal(plan.summary[1], "Replaces the 2 blocks with this one. The board goes from version 2 to 3");
  assert.ok(String(plan.diff).includes("PRIVATE-WATCH") && String(plan.diff).includes("&lt;script&gt;") && !String(plan.diff).includes("<script>"), "the operator sees what adoption would keep, escaped");
  assert.equal(plan.plan.confirm, "Adopt this board");
  assert.deepEqual(await action.apply({ payload: plan.payload }, ctx), { ok: true });
  assert.deepEqual(calls, [["shop", { action: "adopt", proposalId: "p1" }, 2]]);
  b.frozen = true;
  assert.equal((await action.preview({ rule: "shop", expectedVersion: 2, proposalId: "p1" }, ctx)).status, 409);
  b.frozen = false;
  assert.equal((await action.preview({ rule: "shop", expectedVersion: 2, proposalId: "missing" }, ctx)).status, 404);
  const output = String(watchBoard(view({ board: publicBoardSummary(b), rules: [rule()] }, "viewer")));
  assert.ok(!output.includes("PRIVATE-WATCH") && !output.includes("p1"), "proposal text is never public");
  assert.ok(output.includes("2 blocks, 1 proposal and 2 versions kept"));
});

test("watch trigger display includes configured rules before any delivery, the page's fields, and omits secret references and match labels", async () => {
  const { readTriggers } = await import("../src/read-model.mjs");
  const got = readTriggers({ triggersPath: "/fake", fs: { readFileSync() { return JSON.stringify({ version: 1, watchSources: { alerts: { secretEnv: "PRIVATE_SECRET_REFERENCE" } }, triggers: [{ on: { type: "watch", id: "shop", source: "alerts", maxPerDay: 4, fingerprint: ["service", "error.type"], window: "10m", minCount: 5, match: { labels: { service: ["PRIVATE_LABEL"] } } }, decide: { model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.001", act: { investigate: 0.7, ignore: 0.9 }, questions: { act: { type: "choice" } } }, run: { kind: "local", folder: "/shop", flow: "triage", mode: "investigate", issue: { kind: "github", repo: "acme/shop", closeAfter: "6h" } } }] }); } } });
  const t = got.triggers[0];
  assert.equal(t.type, "watch");
  assert.equal(t.source, "alerts");
  assert.equal(t.maxPerDay, 4);
  assert.deepEqual([t.fingerprint, t.window, t.windowMs, t.minCount], [["service", "error.type"], "10m", 600_000, 5]);
  assert.deepEqual(t.issue, { kind: "github", repo: "acme/shop", closeAfter: "6h", closeAfterMs: 6 * H });
  assert.deepEqual(t.decide, { model: "openrouter/typesafe/jev-1.13", act: { investigate: 0.7, ignore: 0.9 }, shadow: true });
  assert.ok(!JSON.stringify(got).includes("PRIVATE_SECRET_REFERENCE") && !JSON.stringify(got).includes("PRIVATE_LABEL"));
  const plain = readTriggers({ triggersPath: "/fake", fs: { readFileSync() { return JSON.stringify({ version: 1, triggers: [{ on: { type: "watch", id: "deploys", source: "hook" }, run: { kind: "local", mode: "issue" } }] }); } } }).triggers[0];
  for (const key of ["fingerprint", "window", "minCount", "issue", "decide"]) assert.ok(!(key in plain), `${key} only where the file says it`);
});

test("a chart is fixed SVG with numeric geometry and escaped labels, and all six board kinds are inert", () => {
  const blocks = [
    { type: "line", title: PRIVATE, traceId: "q1", points: [{ x: "start", y: 2 }, { x: "end", y: 5 }] },
    { type: "table", title: PRIVATE, traceId: "q2", columns: [PRIVATE], rows: [[PRIVATE]] },
    { type: "hypotheses", traceId: "q3", items: [PRIVATE] },
    { type: "timeline", traceId: "q4", items: [{ at: "2026-10-08T11:22:00Z", text: PRIVATE }] },
    { type: "number", traceId: "q5", value: 112, unit: PRIVATE },
    { type: "note", traceId: "q6", text: PRIVATE },
  ];
  const output = String(watchBoard(view({ board: { ...board, blocks }, rules: [rule()] }, "operator")));
  assert.match(output, /<svg class="wwb-line" viewBox="0 0 300 84" preserveAspectRatio="none" role="img" aria-label="[^"]*"><line x1="0" x2="300" y1="80" y2="80"><\/line><polyline points="6.0,50.0 294.0,8.0"><\/polyline><\/svg>/);
  assert.ok(output.includes("&lt;script&gt;"));
  assert.ok(!output.includes("<script>"));
  assert.ok(!output.includes("<style") && !output.includes("<iframe") && !output.includes("<img"));
  assert.ok(output.includes("11:22 ") && output.includes("Trace q6"));
  assert.ok(!String(watchBoard(view({ board: publicBoardSummary({ ...board, blocks }), rules: [rule()] }, "viewer"))).includes("PRIVATE-WATCH"));
});

test("sources: how each is read, its last delivery, what it takes and what it held back, and its secret said to be not known here", () => {
  const data = { sources: [{ id: "alerts", verify: "hmac-sha256" }, { id: "logs", verify: "hmac-sha256", pull: "journald", maxPerDay: 200 }], rules: [{ id: "shop", source: "alerts", summary: { lastDeliveryAt: String(NOW - 12 * 60_000), suppressed: "7", capped: "2" } }, { id: "other", source: "alerts", summary: { lastDeliveryAt: "200000", suppressed: "3", capped: "1" } }], findings: [] };
  assert.deepEqual(sourceSummaries(data)[0], { id: "alerts", verify: "hmac-sha256", lastDeliveryAt: NOW - 12 * 60_000, suppressed: 10, capped: 3 });
  const today = words(watchToday(view(data)));
  assert.match(today, /2 sources send the last one 12m ago, 1 nothing yet 13 held back so far/);
  const output = String(watchRulesCalm(view(data)));
  const said = words(output);
  assert.match(said, new RegExp(`alerts sent to us, signed with hmac-sha256, at most ${WATCH_SOURCE_MAX_PER_DAY.toLocaleString("en-US")} a day\\. Last sent 15:27 UTC ?, 13 held back`), "a source that names no cap takes the contract's");
  assert.match(said, /logs read from journald.*at most 200 a day\. Nothing sent yet/);
  assert.ok(says(output, WATCH_WORDS.secret) && says(output, WATCH_WORDS.refused));
});

test("today in four numbers: what became of each finding since midnight UTC, and a count that is not whole is a floor", () => {
  const f = (id, status, ago = H) => ({ id, status, createdAt: NOW - ago });
  const data = { sources: [{ id: "alerts", verify: "hmac-sha256" }], findings: [], counts: { shop: { today: 6 }, deploys: { today: 2 } }, rules: [rule(), rule({ id: "deploys", index: 3, mode: "issue" })], today: { shop: [f("a", "completed"), f("b", "running"), f("c", "ignored"), f("d", "failed"), f("e", "admitted"), f("old", "completed", 30 * H)], deploys: [f("g", "issue"), f("h", "running")] } };
  assert.deepEqual(todayOf(data, NOW), { looked: 2, issue: 1, nothing: 1, failed: 1, open: 2 }, "yesterday's is not today's, and a rule that keeps issues looks into nothing");
  assert.match(words(watchToday(view(data))), /8 findings 2 rules let them in 2 looked into 1 became an issue, 1 nothing, 1 failed, 2 not decided yet/);
  // The store's counts are whole; the list of what became of them may be cut, and a count may not have been read.
  assert.match(words(watchToday(view({ ...data, todayCut: true }))), /8 findings .* at least 2 looked into/);
  assert.match(words(watchToday(view({ ...data, counts: { shop: { today: 6 }, deploys: null } }))), /at least 6 findings/);
});

test("rules: findings today against the cap are the store's own counts, an unread count is said, and a rule opens under its line", () => {
  const data = { rules: [rule({ summary: { suppressed: "24", capped: "0" } }), rule({ id: "deploys", index: 3, mode: "issue", issue: { kind: "github", repo: "acme/shop" }, maxPerDay: 20 })], sources: [], findings: [], selectedRule: "shop", counts: { shop: { today: 9, cooling: 6, coolingUntil: NOW + 5 * H + 48 * 60_000 }, deploys: null } };
  const closed = String(watchRulesCalm({ ...view(data), query: {} }));
  assert.match(words(closed), /shop from alerts, starts triage 9 of 4 today deploys from alerts, keeps an issue not known/);
  assert.doesNotMatch(closed, /id="p-wwc-one"/);
  const open = String(watchRulesCalm({ ...view(data), query: { rule: "shop" } }));
  const one = words(open.slice(open.indexOf('id="p-wwc-one"') - 20));
  for (const text of ["6 running, the longest 5h 48m", "24 in a cooldown", "rule 3"]) assert.ok(one.includes(text), `${text}: ${one}`);
  assert.match(words(watchRulesCalm(view({ ...data, counts: { shop: { today: 0, cooling: 1, coolingUntil: NOW + 5 * H + 33 * 60_000 } } }))), /1 running, 5h 33m/);
  assert.ok(!open.includes('data-action="watch-rule-set"'), "a viewer gets no Delete");
  assert.ok(says(watchRest(view({ ...data, sources: [{ id: "alerts", verify: "hmac-sha256" }] })), WATCH_WORDS.never), "what a finding never chooses is said where the page says how it decides");
  // An opened rule past the first five stands with them, never behind the count.
  const many = { ...data, counts: {}, rules: Array.from({ length: 9 }, (_, i) => rule({ id: `r${i}`, index: i })) };
  const last = String(watchRulesCalm({ ...view(many), query: { rule: "r8" } }));
  assert.ok(last.indexOf('id="p-wwc-one"') < last.indexOf('class="cl-more"'));
  assert.match(last, /<summary class="cl-more">3 more</);
});

test("a rule's and a source's Change and Delete are an operator's, from the file's own read, with the digest the page drew", () => {
  const data = { rules: [rule()], sources: [{ id: "alerts", verify: "hmac-sha256" }], findings: [], selectedRule: "shop", counts: {} };
  const fileForms = { watchRules: [{ id: "shop", index: 2, entry: { on: { type: "watch", id: "shop" } }, digest: "d".repeat(64) }], watchSources: [{ id: "alerts", source: {}, digest: "e".repeat(64) }] };
  const operator = (readOnly) => ({ ...view(data, "operator", readOnly), data: { watch: data, now: NOW, fileForms } });
  const rules = String(watchRulesCalm(operator(false)));
  // Issue #1359 row 6: Change opens the rule's own Edit tab at its watch form, a source's New automation's watch form with it filled in.
  assert.ok(rules.includes('data-action="watch-rule-set"') && rules.includes(`value="${"d".repeat(64)}"`) && rules.includes('href="/automation/triggers/3/edit#p-wae-watch"'));
  assert.ok(rules.includes('data-action="watch-source-set"') && rules.includes(`value="${"e".repeat(64)}"`) && rules.includes('href="/automation/triggers/new?starts=watch&amp;source=alerts#p-wae-watch"'), rules);
  assert.ok(String(watchToday(operator(false))).includes('href="/automation/triggers/new?starts=watch"'), "Add a rule opens New automation's watch form");
  for (const panel of [watchRulesCalm, watchToday]) assert.doesNotMatch(String(panel(operator(true))), /data-action|triggers\/new/, "a read-only console draws no button");
});

test("findings: an operator's are named by their fields, a viewer's by their fingerprint; each with its events, what became of it and when", async () => {
  const calls = [];
  const operator = await loadWatchData(store(calls), { rule: "shop" }, { privateRead: true });
  assert.deepEqual(calls.find((c) => c[0] === "issue"), ["issue", { target: { kind: "github", repo: "acme/shop" }, source: "alerts", ruleId: "shop", fingerprint: FP }], "the issue is asked by the rule's reviewed target, never the finding's");
  const mine = String(watchFound({ ...view(operator, "operator"), query: { rule: "shop" } }));
  assert.ok(mine.includes("PRIVATE-WATCH") && !mine.includes("<script>"), "a field's value is shown to the operator, escaped");
  assert.match(words(mine), /error, 37 events became acme\/shop#91 14:39 UTC/);
  const viewerData = await loadWatchData(store(), { rule: "shop" });
  assert.deepEqual(viewerData.names, {}, "a shared read reads no finding whole");
  const theirs = String(watchFound({ ...view(viewerData), query: { rule: "shop" } }));
  assert.ok(!theirs.includes("PRIVATE-WATCH") && theirs.includes(`finding ${FP.slice(0, 12)}`));
  assert.ok(FINDINGS_SHOWN >= 1);
});

test("cooldown uses the injected snapshot clock and never invents an expiry", () => {
  const now = 100000;
  assert.equal(cooldownLeft({ dueAt: now - 1000 }, { cooldownMs: 6000 }, now), 5000);
  assert.equal(cooldownLeft({ dueAt: now - 10000 }, { cooldownMs: 6000 }, now), 0);
  assert.equal(cooldownLeft({}, { cooldownMs: 6000 }, now), null);
});

/** The models that decide, as the board and Watch both open them in place. */
const modelsHtml = (v) => modelsParts(v.data.watch).body;

test("model totals count retained decisions, distinguish unrecorded prices and declare truncation floors", () => {
  const findings = [{ decision: { model: "openrouter/classifier", action: "ignore", costUsd: 0.001 } }, { decision: { model: "openrouter/classifier", action: "file_issue" } }, { decision: { model: "bad model text", action: "ignore", costUsd: 100 } }];
  assert.deepEqual(decisionTotals(findings), [{ model: "openrouter/classifier", count: 2, costUsd: 0.001, unpriced: 1, investigate: 0, file_issue: 1, ignore: 1 }]);
  const output = String(modelsHtml(view({ board, findings })));
  for (const text of ["classifier, on OpenRouter", "investigate 0, an issue 1, ignore 1", "$0.001", "1 of the 2", WATCH_WORDS.modelsFloor]) assert.ok(says(output, text), text);
  assert.ok(String(modelsHtml(view({ board, findings: [] }))).includes("No decision is kept"));
});

test("viewer trace shows deterministic checks and counts, with no arbitrary check fields or private state", () => {
  const data = { board, rules: [rule({ windowMs: 600_000, minCount: 5 })], finding: { id: "f1", count: 37, status: "completed", runId: "local-7f21" }, findings: [], trace: [{ kind: "stream", source: "alerts", signature: "verified", count: 37 }, { kind: "rule", checks: { match: "passed", threshold: "at-window-end", cooldown: "active", cap: "passed" }, state: PRIVATE }] };
  const output = String(watchFinding(view(data)));
  assert.ok(output.includes("alerts sent it, and its signature holds"));
  assert.ok(output.includes("The rule matched: 37 events in 10 minutes, it asks 5. In a cooldown, so it is held back"));
  assert.ok(output.includes("local-7f21</span> completed"));
  assert.ok(!output.includes("PRIVATE-WATCH"));
});

test("only an explicit operator page load reads private samples and query state", async () => {
  for (const role of ["viewer", "operator", undefined]) {
    const calls = [];
    const data = await loadPageData("watch-board", { rule: "shop", finding: "f1" }, { watch: store(calls), now: () => 100 }, { role });
    assert.deepEqual(calls.filter((c) => c[0] === "trace").map((c) => c[2]), [{ private: role === "operator" }]);
    const output = String(watchFinding(view(data.watch, role ?? "viewer")));
    assert.equal(output.includes("PRIVATE-WATCH"), role === "operator");
    assert.ok(!output.includes("<script>"));
  }
});

test("the issue a finding keeps: its number, what it says, its last event, when it closes, and the close that did not go well", () => {
  const data = { rules: [rule({ issue: { kind: "github", repo: "acme/shop", closeAfter: "6h", closeAfterMs: 6 * H }, summary: {} })], findings: [{ id: "f1", fingerprint: FP, severity: "warning", count: 6, status: "issue", createdAt: NOW - 12 * 60_000 }], issueFinding: "f1", issues: { [FP]: { state: "mapped", issueId: "91", closeAfterMs: 6 * H, lastEventAt: NOW - 12 * 60_000 } } };
  const output = String(watchBoardRest(view(data)));
  for (const text of ["acme/shop#91", "warning, 6 events: the latest count", "after 6 hours with no new event", "open", "At most 4,096 issues a source"]) assert.ok(output.includes(text), text);
  const uncertain = String(watchBoardRest(view({ ...data, rules: [rule({ issue: data.rules[0].issue, summary: { lastIssueStatus: "uncertain", lastIssueReason: "watch-issue-close-uncertain" } })] })));
  assert.ok(uncertain.includes(WATCH_WORDS.uncertainTitle) && uncertain.includes("Uncertain: GitHub did not answer while the worker closed it. Look at acme/shop."));
  const raced = String(watchBoardRest(view({ ...data, rules: [rule({ issue: data.rules[0].issue, summary: { lastIssueStatus: "active", lastIssueReason: "watch-issue-close-raced" } })] })));
  assert.ok(raced.includes("It opened again at once."));
  const odd = String(watchBoardRest(view({ ...data, rules: [rule({ issue: data.rules[0].issue, summary: { lastIssueStatus: "closed", lastIssueReason: PRIVATE } })] })));
  assert.ok(!odd.includes("PRIVATE-WATCH"), "an arbitrary stored reason is never shown");
  assert.ok(String(watchBoardRest(view({ rules: [rule()], findings: [] }))).includes("This rule keeps no issue"));
});

test("a shared live read stays public even when its caller names an operator", async () => {
  const calls = [];
  await loadPageData("watch-board", { rule: "shop", finding: "f1" }, { watch: store(calls), now: () => 100 }, { role: "operator", live: true });
  assert.deepEqual(calls.filter((c) => c[0] === "finding" || c[0] === "trace").map((c) => c[2]), [{ private: false }, { private: false }]);
});

test("viewers get structural board counts and no agent-authored numeric values", async () => {
  const b = { version: 3, frozen: false, blocks: [{ type: "number", value: 123456789, title: PRIVATE }], proposals: [{ id: "proposal", blocks: [{ type: "number", value: 987654321 }] }], versions: [{ version: 2, blocks: [{ type: "note", text: PRIVATE }] }] };
  const service = store(); service.readBoard = async () => b;
  const loaded = await loadWatchData(service, { rule: "shop" }, { board: true });
  assert.deepEqual(loaded.board, { version: 3, frozen: false, blockCount: 1, proposalCount: 1, versionCount: 1 });
  assert.ok(!JSON.stringify(loaded.board).includes("123456789") && !JSON.stringify(loaded.board).includes("PRIVATE-WATCH"));
  const output = String(watchBoard(view(loaded, "viewer")));
  assert.ok(output.includes("1 block, 1 proposal and 1 version kept"));
  assert.ok(!output.includes("123456789") && !output.includes("987654321"));
});

test("a finding's story: the decision, its model, its cost and whether the provider billed it, and the provider's id for an operator alone", () => {
  const trace = [{ kind: "decide", status: "answered", action: "ignore", model: "openrouter/typesafe/jev-1.13", modelReviewed: true, costUsd: 0.000004, billed: true, responseId: "gen-1764081234-AbCdEf", confidence: 0.93, at: NOW - H }, { kind: "query", status: "completed", rows: 37, query: PRIVATE }];
  const data = { board, rules: [rule()], finding: { id: "f1", status: "ignored" }, findings: [], trace };
  const viewer = String(watchFinding(view(data)));
  assert.ok(viewer.includes("openrouter/typesafe/jev-1.13 decided <b>ignore</b>, sure 0.93, for $0.000004, billed by the provider"), viewer);
  assert.ok(viewer.includes("It asked a reviewed query: 37 rows") && viewer.includes("It was ignored, so nothing more"));
  assert.ok(!viewer.includes("gen-1764081234-AbCdEf") && !viewer.includes("PRIVATE-WATCH"));
  const operator = String(watchFinding(view(data, "operator")));
  assert.ok(operator.includes("gen-1764081234-AbCdEf") && operator.includes("&lt;script&gt;"), "the operator's evidence names it, escaped");
  const unbilled = String(watchFinding(view({ ...data, trace: [{ ...trace[0], billed: "yes" }] })));
  assert.ok(!unbilled.includes("billed by the provider"));
});

test("public trace rendering rejects malformed scalar metadata even from a private-loaded entry", () => {
  const data = { board, rules: [rule()], finding: { id: "f1" }, findings: [], trace: [{ kind: "decide", status: PRIVATE, action: PRIVATE, model: "PRIVATE-MODEL", modelReviewed: false, costUsd: PRIVATE, rows: PRIVATE, at: PRIVATE, confidence: PRIVATE, probabilities: { secret: PRIVATE } }] };
  for (const role of ["viewer", "operator"]) {
    const output = String(watchFinding(view(data, role)));
    assert.ok(!output.includes("PRIVATE-MODEL"));
    assert.ok(!output.includes("PRIVATE-WATCH"), role);
  }
});

test("a watch rule's or a source's Delete previews in red and names what it deletes on its button; adding one does not (issue #1359)", async () => {
  const { FILE_FORM_WRITE_RULES } = await import("../src/console/file-form-actions.mjs");
  const fileForms = { preview: async (name, body) => ({ target: "triggers.json", beforeText: "{}\n", afterText: "{ }\n", summary: ["x"], plan: { title: `${body.rule === null || body.source === null ? "Delete" : "Add"} watch ${name === "watch-rule-set" ? "rule" : "source"} ${body.id}` } }) };
  const ctx = { a: { fileForms }, session: { role: "operator" } };
  for (const [name, key] of [["watch-rule-set", "rule"], ["watch-source-set", "source"]]) {
    const gone = await actionNamed(name).preview({ id: "shop-5xx", [key]: null, expectedDigest: "d".repeat(64) }, ctx);
    assert.equal(gone.danger, true, `${name}: a Delete is red`);
    assert.equal(FILE_FORM_WRITE_RULES[name].confirmLabel(gone), "Delete shop-5xx");
    const added = await actionNamed(name).preview({ id: "shop-5xx", [key]: { on: { type: "watch" } } }, ctx);
    assert.equal(added.danger, undefined, `${name}: an add is not`);
    assert.equal(FILE_FORM_WRITE_RULES[name].confirmLabel(added), `Confirm: add watch ${key} shop-5xx`);
  }
});

test("a finding's story counts each later delivery by what its rule made of it: joined, or held back by the cooldown or the cap (review of #1359)", () => {
  const pair = (status, cooldown = "passed", cap = "passed") => [{ kind: "stream", source: "alerts", signature: "verified", count: 1 }, { kind: "rule", status, checks: { match: "passed", threshold: "at-window-end", cooldown, cap } }];
  const trace = [...pair("held"), ...pair("held"), ...pair("suppressed", "active"), ...pair("suppressed", "active"), ...pair("capped", "passed", "refused")];
  const out = String(watchFinding(view({ board, rules: [rule()], finding: { id: "f1", count: 2 }, findings: [], trace })));
  assert.ok(out.includes("1 more delivery joined it before its window ended"), "only the delivery inside the window joined it");
  assert.ok(out.includes("2 later deliveries of it were held back by its cooldown") && out.includes("1 later delivery of it was held back by its cap"));
  assert.equal(out.match(/sent it, and its signature holds/g).length, 1, "the first delivery is the story's, once");
});

test("each admit names its own run: the decision's job is not the investigation's the finding keeps (review of #1359)", () => {
  const trace = [{ id: "local-dec1:admit", kind: "rule", status: "decision" }, { id: "local-inv2:admit", kind: "rule", status: "investigate" }];
  const out = String(watchFinding(view({ board, rules: [rule()], finding: { id: "f1", runId: "local-inv2", status: "running" }, findings: [], trace })));
  assert.ok(out.includes('It asked its decision model, in <span class="code">local-dec1</span>'), out);
  assert.ok(out.includes('It started triage, read-only, in <span class="code">local-inv2</span>'));
});

test("a rule's board reads the rule's own form for an operator, so its issue links Change when it closes; a viewer's and a read-only page's read none (review of #1359)", async () => {
  const doc = { triggers: [{ on: { type: "watch", id: "shop", source: "alerts" }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop" } } }] };
  const deps = { watch: store(), now: () => NOW, paths: { triggersPath: "/watch-triggers.json" }, fs: { readFileSync: () => JSON.stringify(doc) } };
  const operator = await loadPageData("watch-board", { rule: "shop", finding: "f1" }, deps, { role: "operator" });
  assert.deepEqual(operator.fileForms.watchRules.map((r) => r.id), ["shop"]);
  const out = String(watchBoardRest({ ...view(operator.watch, "operator"), data: { ...operator, watch: operator.watch } }));
  // Issue #1359 row 6: the rule's own Edit tab, at its watch form, where its issue's quiet time is a box.
  assert.ok(out.includes('href="/automation/triggers/1/edit#p-wae-watch">Change when it closes</a>'), out);
  for (const who of [{ role: "viewer" }, { role: "operator", readOnly: true }]) assert.equal((await loadPageData("watch-board", { rule: "shop" }, deps, who)).fileForms, undefined, JSON.stringify(who));
});

test("a board change that loses a race at its Confirm says what the board is now, in its preview's words (review of #1359)", async () => {
  const lost = (answer) => ({ a: { watch: { readBoard: async () => board, mutateBoard: async () => answer } } });
  const plan = await actionNamed("board-clear").preview({ rule: "shop", expectedVersion: 2 }, lost(null));
  const said = async (answer) => (await actionNamed("board-clear").apply({ payload: plan.payload }, lost(answer))).invalid;
  assert.equal(await said({ ok: false, reason: "board-conflict", board: { version: 3 } }), "the board is at version 3 now, and this preview was of version 2. Look at it again. Nothing was changed");
  assert.equal(await said({ ok: false, reason: "board-frozen", board: { version: 2 } }), "the board is frozen: no proposal can be adopted until a person unfreezes it. Nothing was changed");
  assert.equal(await said({ ok: false, reason: "board-proposal-missing" }), "the board proposal is not retained. Nothing was changed");
  assert.equal(await said({ ok: false, reason: "board-version-missing" }), "the board version is not retained. Nothing was changed");
  for (const reason of ["board-conflict", "board-frozen", "board-proposal-missing", "board-version-missing", "board-action-invalid"]) assert.ok(!(await said({ ok: false, reason })).includes(reason), reason);
});

test("a finding refused because its automation is off says so, and one being decided says that, not that it is not known (review of #1359)", () => {
  const row = (f) => String(watchFound({ ...view({ rules: [rule()], sources: [], findings: [{ id: "f1", fingerprint: FP, severity: "error", count: 3, createdAt: NOW - H, ...f }], selectedRule: "shop", counts: {} }), query: { rule: "shop" } }));
  assert.ok(row({ status: "refused", reason: "automation-off" }).includes("its automation is off, so nothing"));
  assert.ok(row({ status: "refused", reason: "watch-config-changed" }).includes("refused: its rule changed"));
  const deciding = row({ status: "deciding", runId: "local-dec1" });
  assert.ok(deciding.includes("being decided") && deciding.includes("finding=f1") && !deciding.includes("not known"), deciding);
  const story = String(watchFinding(view({ board, rules: [rule()], finding: { id: "f1", status: "refused", reason: "automation-off" }, findings: [], trace: [] })));
  assert.ok(story.includes("Nothing started: its automation was switched off"));
});

test("a row's Change opens the fold it names, on the page it lands on and when the fragment moves (review of #1359)", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  const markup = '<!doctype html><html><body data-page="watch"><a href="#wf-rule-shop">Change</a><details class="wf-fold" id="wf-rule-shop"><summary>Change rule shop</summary></details><details class="wf-fold" id="wf-source-alerts"><summary>Change source alerts</summary></details></body></html>';
  const landed = runConsoleScript(CONSOLE_SCRIPT, markup, { url: "/automation/watch?rule=shop#wf-rule-shop" });
  assert.equal(landed.document.getElementById("wf-rule-shop").open, true, "the page a link lands on opens the fold its fragment names");
  assert.notEqual(landed.document.getElementById("wf-source-alerts").open, true, "and no other");
  const here = runConsoleScript(CONSOLE_SCRIPT, markup, { url: "/automation/watch?rule=shop" });
  assert.notEqual(here.document.getElementById("wf-source-alerts").open, true);
  here.hash("#wf-source-alerts");
  assert.equal(here.document.getElementById("wf-source-alerts").open, true, "a Change pressed on the same page opens its fold");
});

test("a rule's Delete while dispatchers read it, and a source's while rules read it, are refused in the card's words (review of #1359)", async () => {
  const { createFileFormActions } = await import("../src/file-forms.mjs");
  const { fileFormValueDigest } = await import("../src/file-form-fields.mjs");
  const rule = (id, source) => ({ on: { type: "watch", id, source, fingerprint: ["service"], window: "10m", cooldown: "1h", maxPerDay: 5 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop" } } });
  const doc = { triggers: [rule("deploys", "release-hook"), rule("shop-5xx", "release-hook")], watchSources: { "release-hook": { verify: "hmac-sha256", secretEnv: "WATCH_RELEASE_SECRET" } }, dispatchers: { "infra-dispatch": { inputs: [{ watchRule: "deploys" }] }, "release-watch": { inputs: [{ watchRule: "deploys" }, { watchRule: "shop-5xx" }] } } };
  const fs = { readFileSync: () => JSON.stringify(doc), statSync: () => ({ mtimeMs: 0, size: 1 }), existsSync: () => true };
  const forms = createFileFormActions({ paths: { triggersPath: "/watch-triggers.json" }, now: () => NOW, fs });
  const who = { surface: "console", role: "operator" };
  const del = (name, id, key, value) => forms.preview(name, { id, [key]: null, expectedDigest: fileFormValueDigest(value) }, who);
  const both = await del("watch-rule-set", "deploys", "rule", doc.triggers[0]);
  assert.deepEqual([both.refusal, both.status], ["infra-dispatch and release-watch read the rule deploys. Take it out of both first. Nothing was changed", 409]);
  assert.equal((await del("watch-rule-set", "shop-5xx", "rule", doc.triggers[1])).refusal, "release-watch reads the rule shop-5xx. Take it out of release-watch first. Nothing was changed");
  assert.equal((await del("watch-source-set", "release-hook", "source", doc.watchSources["release-hook"])).refusal, "the rules deploys and shop-5xx take their findings from release-hook. Delete those rules first, or point them at another source. Nothing was changed");
});

test("a finding opened under another rule's board says whose it is, and its issue closes by the quiet time it opened with (review of #1359)", async () => {
  const other = { ...store(), readFinding: async (id, opts) => ({ id, ruleId: "deploys", source: "alerts", fingerprint: FP, ...(opts.private ? { samples: [PRIVATE] } : {}) }) };
  for (const role of ["viewer", "operator"]) {
    const data = await loadPageData("watch-board", { rule: "shop", finding: "f1" }, { watch: other, now: () => NOW }, { role });
    assert.ok(!data.watch.unavailable, "another rule's finding is not a store that could not be read");
    const out = String(watchFinding(view(data.watch, role)));
    assert.ok(says(out, "This finding is another rule's") && out.includes('href="/automation/watch/board?rule=deploys&amp;finding=f1"') && !out.includes("PRIVATE-WATCH"), out);
  }
  const data = { rules: [rule({ issue: { kind: "github", repo: "acme/shop", closeAfter: "1h", closeAfterMs: H } })], findings: [{ id: "f1", fingerprint: FP, severity: "warning", count: 6, status: "issue", createdAt: NOW - H }], issueFinding: "f1" };
  const closes = (issue) => String(watchBoardRest(view({ ...data, issues: { [FP]: issue } })));
  assert.ok(closes({ state: "mapped", issueId: "91", closeAfterMs: H }).includes("after 1 hour with no new event"));
  assert.ok(closes({ state: "mapped", issueId: "91", closeAfterMs: 6 * H }).includes("not by itself: it opened with 6 hours of quiet, and its rule asks 1 hour now"), "the sweep closes it only while the file still asks what it opened with");
  assert.ok(closes({ state: "mapped", issueId: "91", closeAfterMs: null }).includes("never by itself: no quiet time was set when it opened"));
});

test("Clear's preview says that going back brings the blocks back and never the proposals it takes away (review of #1359)", async () => {
  const ctx = (b) => ({ a: { watch: { readBoard: async () => b } } });
  const withProposals = await actionNamed("board-clear").preview({ rule: "shop", expectedVersion: 2 }, ctx({ ...board, proposals: [{ id: "p1", blocks: [] }] }));
  assert.ok(withProposals.summary.includes("Clear leaves the older versions to go back to: going back brings the blocks back, never the proposals it takes away"));
  const without = await actionNamed("board-clear").preview({ rule: "shop", expectedVersion: 2 }, ctx(board));
  assert.ok(without.summary.includes("Clear leaves the older versions to go back to"));
});

test("a line's top keeps the rate its title names, and each page leads with its data (review of #1359)", async () => {
  const line = (title) => String(watchBoard(view({ board: { ...board, blocks: [{ type: "line", title, traceId: "q1", points: [{ x: "11:22", y: 2 }, { x: "11:31", y: 22 }] }] }, rules: [rule()] }, "operator")));
  assert.ok(line("Timeouts a minute").includes("<span>at most 22 a minute</span>"));
  assert.ok(line("Errors per Hour").includes("<span>at most 22 per hour</span>"));
  assert.ok(line("Checkout errors").includes("<span>at most 22</span>"));
  const { PAGES } = await import("../src/console/pages.mjs");
  assert.ok(PAGES.watch);
  const { renderPage } = await import("../src/console/pages.mjs");
  const order = async (name, qs, data) => [...String((await renderPage(name, { query: Object.fromEntries(new URLSearchParams(qs)), session: { name: "watcher", role: "viewer" }, data: { now: NOW, watch: data }, readOnly: false })).html).matchAll(/id="(p-ww[lc]-[a-z]+)" data-panel/g)].map((m) => m[1]);
  const watchData = { rules: [rule()], sources: [{ id: "alerts", verify: "hmac-sha256" }], findings: [], selectedRule: "shop", counts: {} };
  assert.deepEqual((await order("watch", "rule=shop", watchData)).slice(0, 2), ["p-wwc-today", "p-wwc-found"]);
  assert.equal((await order("watch-board", "rule=shop", { ...watchData, board })).at(-1), "p-wwl-rest");
});

test("what was not read is said so: the page's cards draw nothing of it, a cooldown is not known, and neither is what a source takes", () => {
  assert.equal(watchFound(view({ unavailable: true, selectedRule: "shop", rules: [rule()], findings: [] })), null, "never Nothing yet where nothing was read");
  assert.equal(cooldownsText({ counts: { shop: null } }, rule(), NOW), "not known");
  assert.equal(cooldownsText({}, rule(), NOW), "not known");
  assert.equal(takesText({ id: "gone" }), "how much it takes a day is not known");
  assert.equal(takesText({ id: "a", maxPerDay: 40 }), "at most 40 a day");
});

test("a rule that is off, or gone from the file, says so on its line", () => {
  const data = { sources: [], findings: [], counts: {}, rules: [rule({ off: true }), rule({ id: "old", index: undefined }), rule({ id: "on", index: 4 })] };
  const said = words(watchRulesCalm({ ...view(data), query: {} }));
  assert.match(said, /shop from alerts, starts triage, switched off not known/);
  assert.match(said, /old from alerts, starts triage, not in the file any more not known/);
  assert.match(said, /on from alerts, starts triage not known/);
});

test("today's findings are read for a bounded number of rules and of findings, and a read that stops there makes the numbers a floor", async () => {
  const many = (rules, today) => ({ ...store(), async listRules() { return Array.from({ length: rules }, (_, i) => ({ id: `r${i}`, index: i, source: "alerts", mode: "investigate", flow: "triage", maxPerDay: 4 })); }, async listFindings() { return []; }, async ruleCounts() { return { today, cooling: 0 }; } });
  assert.equal((await loadWatchData(many(2, 3), {})).todayCut, false);
  assert.equal((await loadWatchData(many(RULE_COUNTS_READ + 1, 0), {})).todayCut, true, "a rule past the bound was not asked");
  assert.equal((await loadWatchData(many(2, TODAY_READ + 1), {})).todayCut, true, "a rule with more findings today than are read");
});

test("a finding says where it stands: an issue that may not have been filed, and whether the same thing is still held back", () => {
  const f = (over) => ({ id: "f1", ruleId: "shop", source: "alerts", fingerprint: FP, count: 3, severity: "error", status: "completed", createdAt: NOW - H, dueAt: NOW - H, ...over });
  const page = (finding) => words(watchFinding(view({ rules: [rule()], sources: [], findings: [finding], selectedRule: "shop", counts: {}, finding, trace: [] })));
  assert.match(words(watchFound(view({ rules: [rule()], sources: [], findings: [f({ status: "issue-uncertain" })], selectedRule: "shop", counts: {} }))), /an issue, not known whether it was filed/);
  assert.match(page(f({})), /The same thing is held back for 5h/);
  assert.match(page(f({ dueAt: NOW - 7 * H })), /Its cooldown is over: the same thing is a finding again\./);
});

// Review of #1711.
test("today's small numbers are floors where the big one is, count the rules of the file alone, and an agent is told that it does not read them", () => {
  const f = (id, status) => ({ id, status, createdAt: NOW - H });
  const data = { sources: [{ id: "alerts", verify: "hmac-sha256" }], findings: [], counts: { shop: { today: 500 } }, rules: [rule(), rule({ id: "gone", index: null })], today: { shop: [f("a", "ignored"), f("b", "ignored")], gone: [f("c", "completed"), f("d", "completed")] } };
  assert.deepEqual(todayOf(data, NOW), { looked: 0, issue: 0, nothing: 2, failed: 0, open: 0 }, "a rule gone from the file is in neither count");
  assert.match(words(watchToday(view({ ...data, todayCut: true }))), /at least 0 looked into at least 2 nothing/);
  const agent = words(watchToday({ ...view({ rules: [], sources: [] }), role: "agent" }));
  assert.ok(agent.includes("not in what an agent token reads") && !agent.includes(WATCH_WORDS.noneTitle), agent);
  assert.ok(words(watchToday(view({ rules: [], sources: [] }))).includes(WATCH_WORDS.noneTitle));
});
