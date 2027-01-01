import assert from "node:assert/strict";
import { test } from "node:test";
import { SPEND_DRAW, SPEND_HOSTILE_REASON, SPEND_PANEL_STATES, spendFixture, drawSpend } from "./helpers/spend-goldens.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { assertClean } from "./helpers/console-pages-harness.mjs";
import { SPEND_PANELS } from "../src/console/panels/spend.mjs";

const rendered = Promise.all(Object.entries(SPEND_DRAW).map(async ([key, draw]) => [key, await draw()])).then(Object.fromEntries);
const expected = {
  "spend-other-agent.operator": ["that have none", "Antigravity on mini1", "of a week"],
  "spend-other-agent.viewer": ["that have none", "Antigravity on mini1", "of a week"],
  "spend-breakdown-other-agent.operator": ["no list price"],
  "spend-no-dollar-window.viewer": ["no daily cap", "Charged to the limits", "There is no daily limit"],
  "spend-partial-money.viewer": ["1 run could not be priced", "≥$7.00"],
  "spend-unknown-money.viewer": ["Paid, 7 days not known", "1 run could not be priced"],
  "spend-plan-model.viewer": ["on a plan", "plan-model", "At list price"],
  "spend-whatif-runs.viewer": ["The same 3 runs", "$0.30", "instead of $0.60"],
  "spend-whatif-flow.viewer": ["A run about $0.20", "Runs it could price", "pi-ai fixture"],
  "spend-credit.operator": ["Included credit, this cycle $34.10 of $100.00, of Claude, work. 2 more below", "Claude, work is full, and marked work goes on.", "9 more runs recorded no login"],
  "spend-credit.viewer": ["Claude, claude-team is full, and marked work goes on.", "1 on included credit: $0.94"],
  "spend-credit-agent.viewer": ["What is left of it is not in an agent's read.", "Included credit, 7 days $0.94 of claude-team"],
  "spend-credit-shut.viewer": ["Its jobs wait, and nothing is billed.", "Whether Claude, claude-own has one is not known: mini2 is away."],
  "spend-credit-twelve.operator": ["10 more below", "5 more logins with a credit, by the same rule."],
  "spend-credit-unread.viewer": ["What the plans and the credit they include have left could not be read.", "What is left of it could not be read."],
  "spend-breakdown-credit.operator": ["On included credit 1 run", "By login", "Claude, own", "Neither paid nor on a plan"],
  "spend-breakdown-credit.viewer": ["Runs on its credit", "claude-own"],
  "spend-populated.operator": ["Paid today $11.04", "of $25.00, $4.00 of it held", "≥$43.26", "$22.68 at list price, not paid", "is written on build3 every minute", "If Valkey lost its history"],
  "spend-populated.viewer": ["≥5 $1.30 each, 1 of 5 with no known cost", "Whether 1 more was merged is not known, so it is not counted."],
  "spend-more.operator": ["$12.10 more than the 7 days before. Fix billing issues made $9.40 of it."],
  "spend-less.viewer": ["$6.90 less than the 7 days before."],
  "spend-read-only.operator": ["Every limit"],
  "spend-project.viewer": ["This project has no daily limit of its own"],
  "spend-not-followed-here.operator": ["This console's own machine does not follow its runs. What some runs since", "delivered was not followed, so more may have been merged."],
  "spend-ninety-days.viewer": ["Paid, 90 days ≥$194.46", "Every machine's runs are here since", "Before that some are missing, so every sum is at least this much (≥)."],
  "spend-nothing.operator": ["Paid, 7 days $0.00", "Merged, 7 days not known no worker follows its runs' work yet", "No cap is set, so nothing holds a job back.", "No plan is signed in", "is off on build3", "No project is set up"],
  "spend-long-names.operator": ["a-very-long-name-of-a-skill", "<script>alert(1)</script>"],
  "spend-lost-counter.operator": ["This week's spend counter was lost", "Put it back"],
  "spend-lost-counter-by-hand.operator": ["This week's spend counter was lost", "This page cannot put it back: vera on mini1 is always on", "docs/costs.md"],
  "spend-faults.operator": ["This week's spend counter was lost", "Not all was read Some machines, the plans file and the projects file. In numbers", "The plans file does not load. Until it does, a run on a plan of its own counts as paid here"],
  "spend-lost-counters.operator": ["2 spend counters were lost", "so their caps let too much start. In numbers", "Put this week's back", "Put this month's back", "This month's spend counter was lost. Valkey holds $5.20"],
  "spend-lost-counter.viewer": ["This week's spend counter was lost", "so the weekly cap lets too much start"],
  "spend-metrics-late.operator": ["The metrics file is old", "What the plans and the credit they include have left could not be read."],
  "spend-insights-error.viewer": ["This view could not be read", "The spend history could not be assembled. Nothing is drawn, so nothing here reads as a zero."],
  "spend-costs-unreadable.viewer": ["Paid, 7 days not known the run records could not be read", "On plans, 7 days not known", "The run records were not read", "Every number that needs them is not known, never $0.00", "so no day is drawn"],
  "spend-unknown-holds.operator": ["old-worker does not say what its jobs hold, so that is missing here."],
  "spend-midnight-run.operator": ["In the counter and in neither", "Charged to the limits $0.60"],
  "spend-counters-unreadable.operator": ["The counters could not be read, and the settings file does not load. An amount that is not known is not zero."],
  "spend-split.operator": ["Why the plan says so", "Preview the plan", "Go back to it", "In force", "The same plan"],
  "spend-split-fleet.operator": ["1 project over its share", "$5.80 of $5.00 over", "≥12", "Its floor, dollars", "Folder it runs in"],
  "spend-split-manager-on.operator": ["Stop the manager", "Stop every plan", "Remove the split", "Mondays 06:00"],
  "spend-split-read-only.operator": ["Portfolio manager", "1 project over its share"],
  "spend-split.viewer": ["Budget split", "Every plan that was written", "0123456789abcdef", "2 now, 4 next", "$0.61 median, $1.40 p80, in part", "under 5 items closed", "are what the last snapshot gave the portfolio job"],
  "spend-split-no-envelope.viewer": ["names no envelope (PI_ENVELOPE_FILE), so there is no split and nothing is allocated"],
  "spend-split-kept.operator": ["but a split is still stored", "Remove the split"],
  "spend-split-invalid.operator": ["The envelope does not load"],
  "spend-split-no-plan.viewer": ["Plan none in force the default weights hold", "its default weight"],
  "spend-split-no-snapshot.viewer": ["and there is none yet: it is written when that job starts"],
  "spend-split-snapshot-newer.operator": ["The last snapshot was written by a newer pi-dispatch. Upgrade this console to read it."],
  "spend-split-mismatch.operator": ["The split was made for another envelope", "refuse (envelope-mismatch)"],
  "spend-split-unreachable.viewer": ["The split could not be read", "Nothing was changed."],
  "spend-split-newer.viewer": ["Written by a newer pi-dispatch", "Nothing is drawn of it meanwhile."],
  "spend-split-outside-edit.operator": ["The split was changed outside the console"],
  "spend-split-expected-other.operator": ["The expected envelope is another machine's", "Take this machine's"],
  "spend-split-history-behind.operator": ["The split in force has no row in the history"],
  "spend-capacity.viewer": ["Busy", "build3", "mini1", "mini2", "Jobs only: a machine busy with other work reads as idle"],
  "spend-capacity-no-time.viewer": ["No time in this range yet"],
  "spend-capacity-unreadable.viewer": ["The capacity report could not be read, so nothing is drawn and nothing reads as idle."],
  "spend-capacity-machines-unread.viewer": ["The machines were not read", "How many slots there are is not known; the hours of the records stand."],
  "spend-capacity-truncated.viewer": ["Missing time is no data, never idle."],
  "spend-capacity-fleet.operator": ["There is room", "At most 8 of 9 ran at once", "Jobs keep more than they use", "Who used it hours of work", "1 always-on automation keeps 1 GiB"],
  "spend-capacity-many.operator": ["build-machine-in-the-basement-of-the-second-office-on-the-left", "3 more", "others"],
  "spend-capacity-full.operator": ["Jobs wait for a slot", "91% of your slots were in use."],
  "spend-capacity-residents.viewer": ["1 always-on automation reserves 1 GiB, before any job is admitted."],
  "spend-breakdown-fleet.operator": ["Most fix ≥$20.62", "saves $7.51", "costs $11.55 more", "/srv/work", "Where these numbers come from"],
  "spend-breakdown-read-only.operator": ["Most fix ≥$20.62", "claude-max"],
  "spend-breakdown-plans-unread.operator": ["The plans file (subscriptions.json) does not load, so no plan is known, and runs on one count as paid."],
  "spend-breakdown.viewer": ["Every row", "How money is shown", "Where these numbers come from"],
  "spend-breakdown-unreadable.viewer": ["The run records could not be read, so no money is drawn."],
  "spend-breakdown-triggers-unread.viewer": ["The triggers file does not load, so what each automation paid is not known."],
  "spend-breakdown-empty.viewer": ["No run in the last 7 days", "Try 30 days"],
  "spend-whatif-unknown.viewer": ["No price is known for acme/missing.", "acme/model-1"],
  "spend-whatif-seeded.viewer": ["a guess", "no priced run yet"],
};

test("every Spend state has an explicit nonempty visible assertion and a real whole-page render", async () => {
  assert.deepEqual(Object.keys(expected), [...SPEND_PANEL_STATES]);
  const pages = await rendered;
  for (const [key, pieces] of Object.entries(expected)) {
    assert.ok(pieces.length > 0, key);
    const page = pages[key];
    assert.match(page, /^<!doctype html>\n/, key);
    assertClean(`panels/${key}`, page);
    const visible = cardText(page);
    for (const piece of pieces) assert.ok(visible.includes(piece), `${key}: visible ${JSON.stringify(piece)}`);
  }
});

test("Budget split exposes escaped plan text and structured writes only to operators", async () => {
  const pages = await rendered;
  const operator = pages["spend-split.operator"];
  const viewer = pages["spend-split.viewer"];
  assert.ok(SPEND_HOSTILE_REASON.includes("\u202e"), "the counterexample really contains a directional control");
  assert.ok(operator.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(operator.includes("\\u{202E}") && operator.includes("\\u{0001}"), "invisible controls are drawn as escaped code points");
  assert.ok(!operator.includes("<img src=x"));
  assert.ok(!viewer.replaceAll("Needs a fix", "").includes("Needs") && !viewer.includes("onerror=alert") && !viewer.includes("Why the plan says so"), "viewer markup holds none of the operator reason text");
  for (const action of ["priorities-set", "envelope-set", "allocation-revert"]) {
    assert.ok(operator.includes(`data-action="${action}"`), action);
    assert.ok(!viewer.includes(`data-action="${action}"`), `viewer cannot submit ${action}`);
  }
  assert.ok(!operator.includes("<textarea"), "the budget forms are fields, not a JSON editor");
  assert.ok(cardDocument(operator).nodes.some((node) => node.tag === "input" && node.attrs.name === "index" && node.attrs["data-type"] === "int" && node.attrs.value === "1"), "Revert row 2 carries machine index1");
});

test("a model carried by a plan was paid nothing and says so in words, with its list price in a column of its own", async () => {
  const page = cardDocument((await rendered)["spend-plan-model.viewer"]);
  const panel = page.byId.get("p-wspc-planrows");
  const row = page.descendants(panel).find((n) => n.tag === "tr" && cardText(page.within(n)).includes("plan-model"));
  assert.ok(row, "the plan's model has its own row");
  assert.match(cardText(page.within(row)), /plan-model row 2 on a plan 1 \$0\.00 \$1\.25/);
});

test("the fixture supplies nonzero folds, holds and per-host capacity instead of empty placeholders", () => {
  const p = spendFixture();
  assert.equal(p.fold.provenance.runsTotal, 3);
  assert.equal(p.spend.today.heldMicros, 2000000);
  assert.equal(p.capacity.hosts.length, 3);
  assert.ok(p.capacity.fleet.peak > 0);
  for (const [page, panels] of Object.entries(SPEND_PANELS)) assert.ok(panels.length >= 4, page);
});


test("all four Spend views enforce the local-path boundary even when a viewer asks for full paths", async () => {
  const secret = "/srv/private-operator/work/customer-site";
  for (const page of ["insights", "insights-budget-split", "insights-capacity", "insights-breakdown"]) {
    const payload = spendFixture();
    payload.budget.dollars.windows.push({ ledger: "scope", name: secret, window: "day", counterMicros: 100, capMicros: 200 });
    payload.budget.scoped.push({ scope: secret, usd: { day: { usedMicros: 100, capMicros: 200 } } });
    payload.paid.repository.push({ ...payload.paid.repository[0], key: `local:${secret}` });
    payload.fold.byRepo.push({ key: `local:${secret}`, label: secret, kind: "local", runs: 1, tokens: 100, cost: { usd: .1, class: "metered" } });
    const folder = payload.graph.folders.find((f) => f.kind === "local");
    folder.path = secret;
    folder.label = "customer-site";
    for (const query of ["range=7d", "range=7d&paths=full"]) {
      const doc = await drawSpend(page, { role: "viewer", query, payload });
      assert.ok(!doc.includes("private-operator"), `${page} ${query}: no parent path in visible or hidden markup`);
      assertClean(`${page}/hostile-path`, doc);
      if (["insights", "insights-breakdown"].includes(page)) assert.ok(doc.includes("customer-site"), `${page}: the folder is actually drawn by basename`);
    }
    if (["insights", "insights-breakdown"].includes(page)) {
      const ordinary = await drawSpend(page, { role: "operator", query: "range=7d", payload });
      assert.ok(!ordinary.includes("private-operator"), `${page}: operators also opt in to full paths`);
      const full = await drawSpend(page, { role: "operator", query: "range=7d&paths=full", payload });
      assert.ok(full.includes(secret), `${page}: the operator opt-in really reveals the same folder`);
    }
  }
});

test("the split's numbers name what is left, the floors, how long the plan stands and until when", async () => {
  const page = (await rendered)["spend-split.operator"];
  const panel = cardDocument(page); const top = panel.within(panel.byId.get("p-wsbs-table"));
  for (const piece of ["$0.00 left; floors $5.00", "24 hours left in force", "written by pm-weekly on acme/model-1"]) assert.ok(cardText(top).includes(piece), piece);
  assert.match(top, /datetime="2026-10-09/);
});

test("a refusal nobody had is counted as 0 by name, and one that was not counted is not known", async () => {
  const text = cardText((await rendered)["spend-split.viewer"]);
  for (const words of ["their project's share was used up 0", "a dollar limit was used up not known", "the split was made for another envelope 0", "no envelope 0", "too much for one snapshot 0"]) assert.ok(text.includes(words), words);
  assert.match(cardText((await rendered)["spend-split-fleet.operator"]), /a dollar limit was used up \d/);
});

test("a console that takes no changes offers none on any Spend view, and says why where a form would be", async () => {
  const pages = await rendered;
  for (const key of ["spend-read-only.operator", "spend-split-read-only.operator", "spend-breakdown-read-only.operator"]) {
    const panels = cardDocument(pages[key]).nodes.filter((n) => n.attrs["data-action"] !== undefined).map((n) => n.attrs["data-action"]);
    assert.deepEqual(panels.filter((a) => /restore|priorities|envelope|allocation|split|plan-|portfolio|metrics|trigger/.test(a)), [], key);
  }
});
