// Issue #1359: the watch the WorkWatchCalm card draws, as the console's watch store answers it: two sources, the rules shop-5xx
// (the fixture's rule 10) and deploys (rule 11), four findings of shop-5xx, one finding's story, the issue another keeps and the rule's
// board with a proposal waiting. Plain data and no import, so the page harness can load it before it freezes the clock.

const MIN = 60_000;
const H = 60 * MIN;
const hex = (c) => c.repeat(64);
const JEV = "openrouter/typesafe/jev-1.13";

/** The store's answers at the instant `now`; `over` replaces any of them (`listRules`, `readBoard`, ...). */
export function watchStoreFixture(now, over = {}) {
  const at = (minutes) => now - minutes * MIN;
  const finding = (id, minutes, fp, severity, count, status, decision, extra = {}) => ({ id, ruleId: "shop-5xx", source: "prod-alerts", fingerprint: hex(fp), severity, count, firstSeen: new Date(at(minutes + 10)).toISOString(), lastSeen: new Date(at(minutes)).toISOString(), createdAt: at(minutes), dueAt: at(minutes) + 10 * MIN, status, decision: { model: JEV, shadow: false, costUsd: 0.00002, ...decision }, ...extra });
  const findings = [
    finding("finding-4", 12, "a", "warning", 6, "issue", { action: "file_issue", confidence: 0.71, probabilities: { investigate: 0.24, file_issue: 0.71, ignore: 0.05 } }),
    finding("finding-1", 89, "b", "error", 37, "completed", { action: "investigate", confidence: 0.82, probabilities: { investigate: 0.82, file_issue: 0.15, ignore: 0.03 } }, { runId: "local-7f21" }),
    finding("finding-3", 248, "c", "critical", 112, "completed", { action: "investigate", confidence: 0.74, probabilities: { investigate: 0.74, file_issue: 0.22, ignore: 0.04 } }, { runId: "local-6c10" }),
    finding("finding-2", 397, "d", "error", 8, "ignored", { action: "ignore", confidence: 0.93, probabilities: { investigate: 0.05, file_issue: 0.02, ignore: 0.93 } }),
  ];
  const release = { id: "finding-9", ruleId: "deploys", source: "release-hook", fingerprint: hex("e"), severity: null, count: 1, createdAt: at(27), dueAt: at(27), status: "issue" };
  const fields = { "finding-4": { service: "search", "error.type": "TimeoutError" }, "finding-1": { service: "checkout", "error.type": "TimeoutError" }, "finding-3": { service: "payments", "error.type": "ProviderTimeout" }, "finding-2": { service: "checkout", "error.type": "AbortError" } };
  const store = {
    listSources: async () => [{ id: "prod-alerts", verify: "hmac-sha256", maxPerDay: 1000 }, { id: "release-hook", verify: "hmac-sha256", maxPerDay: 200 }],
    listRules: async () => [
      { type: "watch", id: "shop-5xx", index: 9, source: "prod-alerts", flow: "triage-incident", mode: "investigate", maxPerDay: 12, cooldownMs: 6 * H, window: "10m", windowMs: 10 * MIN, minCount: 5, fingerprint: ["service", "error.type"], issue: { kind: "github", repo: "acme/shop", closeAfter: "6h", closeAfterMs: 6 * H }, decide: { model: JEV, act: { investigate: 0.7, ignore: 0.9 }, shadow: false }, summary: { held: "9", suppressed: "24", capped: "0", lastDeliveryAt: String(at(12)) } },
      { type: "watch", id: "deploys", index: 10, source: "release-hook", mode: "issue", maxPerDay: 20, cooldownMs: 6 * H, window: "5m", windowMs: 5 * MIN, minCount: 1, fingerprint: ["release"], issue: { kind: "github", repo: "acme/shop" }, summary: { held: "1", lastDeliveryAt: String(at(27)) } },
    ],
    listFindings: async (rule) => (rule === "shop-5xx" ? findings : rule === "deploys" ? [release] : []),
    // The longest cooldown of shop-5xx is its newest finding's (finding-4: due 10 minutes after it, then 6 hours), as its row says.
    ruleCounts: async (source, rule) => (rule === "shop-5xx" ? { today: findings.length, cooling: 2, coolingUntil: at(12) + 10 * MIN + 6 * H } : { today: 1, cooling: 1, coolingUntil: now + 5 * H + 33 * MIN }),
    readIssue: async ({ fingerprint }) => (fingerprint === hex("a") ? { state: "mapped", issueId: "91", closeAfterMs: 6 * H, lastEventAt: at(12) } : null),
    readFinding: async (id, opts) => {
      const f = findings.find((x) => x.id === id);
      if (!f) return null;
      return opts?.private ? { ...f, fields: fields[id], samples: id === "finding-1" ? ["Checkout TimeoutError: pool acquire exceeded the wait limit."] : [] } : f;
    },
    readTrace: async (id, opts) => (id !== "finding-1" ? [] : [
      { kind: "stream", source: "prod-alerts", signature: "verified", count: 31, at: at(89) },
      { kind: "rule", ruleId: "shop-5xx", status: "held", checks: { match: "passed", threshold: "at-window-end", cooldown: "passed", cap: "passed" }, at: at(89) },
      { kind: "stream", source: "prod-alerts", signature: "verified", count: 6, at: at(85) },
      { kind: "rule", ruleId: "shop-5xx", status: "held", checks: { match: "passed", threshold: "at-window-end", cooldown: "passed", cap: "passed" }, at: at(85) },
      { id: "local-7f00:admit", kind: "rule", status: "decision", ruleId: "shop-5xx", at: at(88) },
      { kind: "decide", status: "answered", action: "investigate", model: JEV, modelReviewed: true, costUsd: 0.00002, billed: true, confidence: 0.82, probabilities: { investigate: 0.82, file_issue: 0.15, ignore: 0.03 }, at: at(88), ...(opts?.private ? { state: { service: "checkout", "error.type": "TimeoutError", severity: "error", count: 37, window: "10m" }, responseId: "gen-1791473948-Jev7f21" } : {}) },
      { id: "local-7f21:admit", kind: "rule", status: "investigate", ruleId: "shop-5xx", at: at(88) },
      { kind: "query", status: "completed", rows: 60, at: at(85), ...(opts?.private ? { query: "errors_by_minute: sum(rate(checkout_errors[5m])), trace q1" } : {}) },
    ]),
    readBoard: async () => ({ ruleId: "shop-5xx", version: 2, frozen: false, versions: [{ version: 1, blocks: [] }, { version: 2, blocks: [] }], blocks: BOARD_BLOCKS, proposals: [{ id: "proposal-1", runId: "finding-1", createdAt: at(82), blocks: PROPOSED_BLOCKS }] }),
    ...over,
  };
  return store;
}

/**
 * The fixture's two watch rules and their sources as a triggers file holds them, so an operator's Watch draws each row's Change
 * and Delete: the page harness gives Watch's shots the file forms of this document alone, and leaves the fixture deployment's
 * triggers file, which every other list draws, as it is.
 */
export const WATCH_FILE = Object.freeze({
  watchSources: { "prod-alerts": { verify: "hmac-sha256", secretEnv: "WATCH_PROD_ALERTS_SECRET", maxPerDay: 1000 }, "release-hook": { verify: "hmac-sha256", secretEnv: "WATCH_RELEASE_HOOK_SECRET", maxPerDay: 200 } },
  triggers: [
    { on: { type: "watch", id: "shop-5xx", source: "prod-alerts", fingerprint: ["service", "error.type"], minCount: 5, window: "10m", cooldown: "6h", maxPerDay: 12 }, decide: { model: JEV, maxCostUsd: "0.001", act: { investigate: 0.7, ignore: 0.9 }, shadow: false }, run: { kind: "local", mode: "investigate", folder: "/srv/shop", flow: "triage-incident", maxCostUsd: "0.40", issue: { kind: "github", repo: "acme/shop", closeAfter: "6h" } } },
    { on: { type: "watch", id: "deploys", source: "release-hook", fingerprint: ["release"], window: "5m", cooldown: "6h", maxPerDay: 20 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop" } } },
  ],
});

/** The board shop-5xx keeps: one block of each kind the store takes. */
export const BOARD_BLOCKS = Object.freeze([
  { id: "count", type: "number", title: "Payment timeouts", value: 112, unit: "in 10 minutes", traceId: "q1" },
  { id: "trend", type: "line", title: "Timeouts a minute", traceId: "q1", points: [2, 4, 6, 9, 14, 18, 22, 17, 11, 8].map((y, i) => ({ x: `11:${String(22 + i)}`, y })) },
  { id: "routes", type: "table", title: "Slowest routes", traceId: "q2", columns: ["Route", "Timeouts", "p95"], rows: [["/payment/charge", 88, "12.4s"], ["/payment/refund", 24, "9.6s"]] },
  { id: "looks", type: "note", title: "What it looks like", text: "The provider answers late from 11:22. Nothing was released since yesterday.", traceId: "n1" },
  { id: "ideas", type: "hypotheses", title: "Ideas", items: ["the provider slowed down", "our own wait limit is too short"], traceId: "h1" },
  { id: "order", type: "timeline", title: "In order", items: [{ at: "2026-10-08T11:22:00.000Z", text: "the first timeouts" }, { at: "2026-10-08T11:28:00.000Z", text: "the peak, 22 a minute" }, { at: "2026-10-08T11:31:00.000Z", text: "shop-5xx admits it" }], traceId: "t1" },
]);

/** What the job on checkout's timeouts proposed. */
export const PROPOSED_BLOCKS = Object.freeze([
  { id: "trend", type: "line", title: "Checkout timeouts a minute", traceId: "q1", points: [1, 1, 2, 3, 3, 4, 5, 6, 6, 6].map((y, i) => ({ x: `14:${String(i + 1).padStart(2, "0")}`, y })) },
  { id: "pool", type: "note", title: "What fills the pool", text: "Report queries hold their connection for 40s. The pool has 20.", traceId: "n1" },
]);
