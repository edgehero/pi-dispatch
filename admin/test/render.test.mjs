import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { KNOWN_KEYS } from "@edgehero/pi-dispatch/runtime-settings";
import { renderStatus, renderRuns, renderBudget, renderScopedLimits, renderTriggers, renderSettingsView, renderWhatIf, commandSlashLabel, renderAllocations } from "../src/render.mjs";

test("render.mjs has no path to raw .log content", () => {
  const src = readFileSync(fileURLToPath(new URL("../src/render.mjs", import.meta.url)), "utf8");
  // A renderer has no I/O: no fs read and no call into the log tail. (A doc comment may name `.log`;
  // what matters is that no code path reads one.) The ban is on THIS module's own reads, not on its
  // import graph -- and that distinction became load-bearing rather than academic when render.mjs began
  // importing the worker's KNOWN_KEYS. Before that its whole graph was render -> panel -> budget, which
  // reaches NO node builtin; runtime-settings pulls in config.mjs and with it node:fs, node:os, node:path
  // and node:child_process. Admissible, and checked rather than assumed: none of those modules executes a
  // top-level statement, so importing render.mjs performs no read and touches no env. What must stay
  // absent is a read written HERE, which is what this regex sees.
  assert.ok(
    !/readLogTail|readFileSync|\breadFile\b|require\(|import\s+.*node:fs/.test(src),
    "renderers must never read raw log content -- that surface belongs to the overlay viewer only",
  );
});

test("the settings view covers every key the worker will accept, because it IS that array", () => {
  // Not a second list to keep true: renderSettingsView loops KNOWN_KEYS itself. The assertion is that a
  // key added to the worker's overlay shows up here with no edit -- an unset one rendering as "(unset)"
  // is the whole point of the view, so a key it cannot print is a knob an operator sets and never sees.
  const out = renderSettingsView({ settings: {}, path: "/tmp/settings.json" });
  for (const key of KNOWN_KEYS) assert.match(out, new RegExp(key), `the settings view must print ${key}`);
});

test("renderStatus shows paused state, counts, and workers", () => {
  const out = renderStatus({
    pausedState: false,
    counts: { waiting: 2, active: 1, paused: 0, delayed: 0, failed: 3 },
    workers: 1,
  });
  assert.match(out, /Queue: running/);
  assert.match(out, /waiting 2/);
  assert.match(out, /failed 3/);
  assert.match(out, /workers: 1/);
});

test("renderStatus reports paused and unreachable", () => {
  assert.match(renderStatus({ pausedState: true, counts: {}, workers: "unknown" }), /Queue: paused/);
  assert.match(renderStatus({ unreachable: "down" }), /unreachable \(down\)/);
});

// Issue #1064: `/dispatch status` over a queue Valkey answers with an error said the whole queue was unreachable.
test("renderStatus over a status read that left a queue out names it under the counts, and never calls a fleet nobody read running (#1064)", async () => {
  const { readQueueState } = await import("../src/read-model.mjs");
  const reply = () => Promise.reject(Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" }));
  const lost = () => Promise.reject(new Error("Connection is closed."));
  // The real status read over queues whose reads answer as `state` says: paused or not, the paused read answered with
  // an error, or a connection that failed.
  const status = async (state) => renderStatus(await readQueueState({
    url: "redis://unused", parseConnectionFn: () => ({}),
    redisFn: () => ({ on() {}, disconnect() {}, async smembers() { return []; }, async scan() { return ["0", Object.keys(state).filter((n) => n !== "pi-jobs").map((n) => `bull:${n}:meta`)]; } }),
    makeQueueFn: (_c, opts) => {
      const kind = state[opts?.name ?? "pi-jobs"];
      return {
        isPaused: () => (kind === "errored" ? reply() : kind === "lost" ? lost() : Promise.resolve(kind === true)),
        getJobCounts: () => (kind === "lost" ? lost() : Promise.resolve({ waiting: 2, active: 1, paused: kind === true ? 3 : 0, delayed: 0, failed: 0 })),
        async getWorkers() { return [{}]; }, async close() {},
      };
    },
  }));
  const LINE = "  Not read, so not in these counts: pi-jobs@hostb (Valkey answered WRONGTYPE); whether it is paused is not known";
  assert.equal(await status({ "pi-jobs": true, "pi-jobs@hostb": "errored" }), `Queue: PARTIALLY paused\n  waiting 2  active 1  paused 3  delayed 0  failed 0\n${LINE}\n  workers: 1`, "every queue that was read is paused: partly, never wholly");
  assert.equal(await status({ "pi-jobs": false, "pi-jobs@hostb": "errored" }), `Queue: running\n  waiting 2  active 1  paused 0  delayed 0  failed 0\n${LINE}\n  workers: 1`, "the queue that was read runs, and the line says which one was not");
  // A queue whose read got no answer, beside one that answered, is named in the same sentence.
  assert.equal(await status({ "pi-jobs": false, "pi-jobs@hosta": "lost", "pi-jobs@hostb": "errored" }), "Queue: running\n  waiting 2  active 1  paused 0  delayed 0  failed 0\n  Not read, so not in these counts: pi-jobs@hostb (Valkey answered WRONGTYPE), pi-jobs@hosta (no answer); whether they are paused is not known\n  workers: 1");
  // No queue was read: nothing here read a queue that runs.
  assert.equal(await status({ "pi-jobs": "errored", "pi-jobs@hostb": "errored" }), "Queue: not known\n  waiting 0  active 0  paused 0  delayed 0  failed 0\n  Not read, so not in these counts: pi-jobs (Valkey answered WRONGTYPE), pi-jobs@hostb (Valkey answered WRONGTYPE); whether they are paused is not known\n  workers: 1");
  // Read whole, the text is as it was, byte for byte; and nothing answered is still the one unreachable line.
  assert.equal(await status({ "pi-jobs": true, "pi-jobs@hostb": true }), "Queue: paused\n  waiting 4  active 2  paused 6  delayed 0  failed 0\n  workers: 1");
  assert.equal(await status({ "pi-jobs": "lost", "pi-jobs@hostb": "lost" }), "Queue: unreachable (Connection is closed.)");
  // A queue's name is scrubbed like every other cell.
  assert.doesNotMatch(renderStatus({ pausedState: false, counts: {}, workers: 1, queues: 2, partial: true, unavailableQueues: ["pi-jobs@h\u001b[31mx"], queueErrors: { "pi-jobs@h\u001b[31mx": "ERR" } }), /\u001b/);
});

test("renderStatus names the delayed parts only when handed them -- absent stays byte-identical (issue #289)", () => {
  const queue = { pausedState: false, counts: { waiting: 2, active: 1, paused: 0, delayed: 4, failed: 3 }, workers: 1 };
  // The EXACT pre-#289 output, pinned: the second argument absent must change nothing.
  assert.equal(renderStatus(queue), "Queue: running\n  waiting 2  active 1  paused 0  delayed 4  failed 3\n  workers: 1");
  const explained = renderStatus(queue, { heldCount: 2, cronNext: 1 });
  assert.match(explained, /delayed: 1 cron-next, 2 held on waitFor, 1 other/, "each part from its own source, the remainder called what it is");
  // A part the caller could not read arrives undefined and is not named -- never an invented number.
  const partial = renderStatus(queue, { heldCount: 2, cronNext: undefined });
  assert.match(partial, /delayed: 2 held on waitFor, 2 other/);
  assert.doesNotMatch(partial, /cron-next/);
  // No delayed jobs, or no explainable part: no breakdown line at all.
  assert.doesNotMatch(renderStatus({ ...queue, counts: { ...queue.counts, delayed: 0 } }, { heldCount: 2, cronNext: 1 }), /delayed:/);
  assert.doesNotMatch(renderStatus(queue, { heldCount: 0, cronNext: 0 }), /delayed:/);
  // The clamp: parts exceeding the count never print a negative remainder.
  assert.doesNotMatch(renderStatus({ ...queue, counts: { ...queue.counts, delayed: 1 } }, { heldCount: 4, cronNext: 1 }), /-\d+ other|0 other/);
});

test("renderRuns aligns columns with a header and a data row, including the chain marker", () => {
  const out = renderRuns([
    {
      jobId: "j1",
      target: "o/r#5",
      flow: "fix",
      outcome: "completed",
      reason: null,
      turns: 4,
      chainDepth: 1,
      endedAt: "2026-07-21T00:00:00.000Z",
    },
  ]);
  assert.match(out, /JOB ID/);
  assert.match(out, /CHAIN/);
  assert.match(out, /j1/);
  assert.match(out, /o\/r#5/);
  assert.match(out, /completed/);
  assert.match(out, /\bd1\b/, "a chained child renders a d<n> depth marker");
  // Issue #712: no VENUE column for a list of local runs (a record naming none is one); with a run elsewhere, every
  // row names its venue, `local` included.
  assert.doesNotMatch(out, /VENUE/);
  assert.doesNotMatch(renderRuns([{ jobId: "j1", backend: "local" }]), /VENUE/);
  const mixed = renderRuns([{ jobId: "j1" }, { jobId: "j2", backend: "openshell" }]).split("\n");
  assert.match(mixed[0], /VENUE/);
  assert.match(mixed[1], /^j1\b.*\blocal\b/);
  assert.match(mixed[2], /^j2\b.*\bopenshell\b/);
});

test("renderRuns surfaces per-job tokens and cost, and dashes them when usage is absent", () => {
  const out = renderRuns([
    { jobId: "j1", target: "o/r#5", flow: "fix", outcome: "completed", turns: 4, tokens: { input: 4000, output: 1000, total: 5000, cost: 0.0523 }, endedAt: "2026-07-21T00:00:00.000Z" },
    { jobId: "j2", target: "o/r#6", flow: "fix", outcome: "failed", turns: null, tokens: null, endedAt: "2026-07-21T00:01:00.000Z" },
  ]);
  assert.match(out, /TOKENS/);
  assert.match(out, /COST/);
  assert.match(out, /\b5000\b/, "total tokens render for a run that reported usage");
  assert.match(out, /\$0\.0523/, "cost renders as a $-prefixed fixed-decimal");
  const noUsageRow = out.split("\n").find((l) => l.includes("j2"));
  assert.match(noUsageRow, /-/, "a run without usage dashes its token/cost cells");
});

test("renderRuns renders a fully-null record as dashes (chain column included)", () => {
  const out = renderRuns([{ jobId: null, target: null, flow: null, outcome: null, reason: null, turns: null, chainDepth: null, endedAt: null }]);
  assert.match(out, /CHAIN/);
  const dataRow = out.split("\n")[1];
  assert.match(dataRow, /^-(\s+-)+\s*$/, "a non-chain record renders '-' in the chain column");
});

test("renderRuns' REASON column holds a token only: an older worker's error text is shown as no reason, a recovery end reads failed", () => {
  const base = { jobId: "gh-1", target: "acme/web#1", flow: "fix", turns: 2, chainDepth: null, endedAt: "2026-10-08T12:00:00.000Z" };
  const out = renderRuns([{ ...base, outcome: "failed", reason: "infra failure, container exit 1" }, { ...base, jobId: "gh-2", outcome: "policy", reason: "recovery-cap" }]);
  assert.ok(!out.includes("infra failure"), "the error's own words are shown nowhere");
  const [, first, second] = out.split("\n");
  assert.match(first, /\bfailed\s+-\s/, "no reason");
  assert.match(second, /\bfailed\s+recovery-cap\s/);
});

test("renderRuns degrades on empty and unreachable inputs", () => {
  assert.match(renderRuns([]), /No runs/);
  assert.match(renderRuns({ unreachable: "x" }), /unreachable/);
});

test("renderBudget shows the day window's reserved count and the overlay-derived cap", () => {
  const out = renderBudget({ budget: { day: 5, week: 0, month: 0 }, settings: { path: "/s", overlay: { dailyCap: 25 } } });
  assert.match(out, /day: reserved 5 \/ cap 25 \(overlay\)/);
});

test("renderBudget marks the day cap unknown when the overlay omits dailyCap", () => {
  const out = renderBudget({ budget: { day: 0 }, settings: { path: "/s", overlay: {} } });
  assert.match(out, /day: reserved 0 \/ cap unknown/);
});

test("renderBudget shows week/month windows only when the overlay sets their cap (or they are reserving)", () => {
  const withCaps = renderBudget({
    budget: { day: 1, week: 4, month: 9 },
    settings: { path: "/s", overlay: { dailyCap: 25, weeklyCap: 100, monthlyCap: 400 } },
  });
  assert.match(withCaps, /week: reserved 4 \/ cap 100 \(overlay\)/);
  assert.match(withCaps, /month: reserved 9 \/ cap 400 \(overlay\)/);

  // No overlay week/month caps and zero reserved -> those lines are omitted (window not in play).
  const dayOnly = renderBudget({ budget: { day: 1, week: 0, month: 0 }, settings: { path: "/s", overlay: { dailyCap: 25 } } });
  assert.doesNotMatch(dayOnly, /week:/);
  assert.doesNotMatch(dayOnly, /month:/);

  // An env-configured window the admin cannot read the cap for still surfaces once it is reserving.
  const envWeek = renderBudget({ budget: { day: 1, week: 3, month: 0 }, settings: { path: "/s", overlay: { dailyCap: 25 } } });
  assert.match(envWeek, /week: reserved 3 \/ cap unknown/);
});

test("renderBudget marks a window soft-hold / over via the shared windowState, and shows the band", () => {
  // day cap 10, softHoldPct 80 -> threshold 8; reserved 9 is inside the band.
  const soft = renderBudget({ budget: { day: 9 }, settings: { path: "/s", overlay: { dailyCap: 10, softHoldPct: 80 } } });
  assert.match(soft, /day: reserved 9 \/ cap 10 \(overlay\) \[soft-hold\]/);
  assert.match(soft, /soft-hold band: 80%/);

  const over = renderBudget({ budget: { day: 11 }, settings: { path: "/s", overlay: { dailyCap: 10 } } });
  assert.match(over, /\[over\]/);
});

test("renderBudget reports unreachable", () => {
  assert.match(renderBudget({ budget: { unreachable: "down" }, settings: {} }), /unreachable/);
});

test("renderTriggers lists schedulers with next + overdue drift and a label trigger line", () => {
  const out = renderTriggers({
    schedulers: [{ key: "s1", next: Date.UTC(2026, 6, 21, 0, 0, 0), overdueMs: 5000 }],
    triggers: { triggers: [{ type: "label", any: ["pi:frontend"], all: [], none: ["wontfix"], flow: "frontend-fix" }] },
  });
  assert.match(out, /s1/);
  assert.match(out, /next 2026-07-21T00:00:00.000Z/);
  assert.match(out, /overdue by 5s/);
  assert.match(out, /label {2}any\[pi:frontend\] none\[wontfix\] → frontend-fix/);
});

test("renderTriggers names a scheduler by its key alone: one whose key the reader refused is -, never BullMQ's job name", () => {
  const out = renderTriggers({ schedulers: [{ key: null, name: "local", next: Date.UTC(2026, 6, 21, 3, 0, 0), overdueMs: null }, { key: "nightly-tidy", name: "local", next: Date.UTC(2026, 6, 21, 4, 0, 0), overdueMs: null }], triggers: { triggers: [] } });
  assert.match(out, /^ {2}- {2}next 2026-07-21T03:00:00\.000Z$/m);
  assert.match(out, /^ {2}nightly-tidy {2}next 2026-07-21T04:00:00\.000Z$/m);
  assert.doesNotMatch(out, /local/);
});

test("renderTriggers renders each of the four on.types", () => {
  const out = renderTriggers({
    schedulers: [],
    triggers: {
      triggers: [
        { type: "cron", id: "nightly", pattern: "0 3 * * *", folder: "/srv/p", flow: "tidy" },
        { type: "label", any: ["pi:frontend"], all: [], none: [], flow: "frontend-fix" },
        { type: "comment", phrase: "@pi", flow: "fix" },
        { type: "pull_request", action: ["labeled"], any: ["pi:review"], all: [], none: [], flow: "review" },
      ],
    },
  });
  assert.match(out, /cron {2}nightly {2}0 3 \* \* \* → \/srv\/p\/tidy/);
  assert.match(out, /label {2}any\[pi:frontend\] → frontend-fix/);
  assert.match(out, /comment {2}"@pi" → fix/);
  assert.match(out, /pull_request {2}action\[labeled\] any\[pi:review\] → review/);
});

test("renderTriggers renders an issue trigger: action word, and #number when narrowed (#231)", () => {
  // pull_request's line shape with the item number in the clause slot -- the plain twin of the dashboard's
  // issue row, which must state the same facts. An ARMED one-shot now carries [once] (the marker this
  // comment used to defer to a later phase); a standing rule's line is byte-identical to before.
  const out = renderTriggers({
    schedulers: [],
    triggers: {
      triggers: [
        { type: "issue", action: ["closed"], number: 40, once: true, flow: "deploy", forge: "github", packages: false },
        { type: "issue", action: ["close"], number: null, once: false, flow: "announce", forge: "gitlab", packages: false },
      ],
    },
  });
  assert.match(out, /issue {2}action\[closed\] #40 → deploy {2}\[once\]$/m, "a narrowed one-shot names its item and its armed state");
  assert.match(out, /issue {2}action\[close\] → announce {2}\[gitlab\]$/m, "an unnarrowed rule ends at the action, and a non-github forge is named");
});

test("the one-shot badges: [once] armed, [spent] disarmed, absent otherwise -- both close-capable kinds (#231)", () => {
  // The plain surface must state the same facts as the colored one (renderRunList's rule): an armed
  // one-shot and a spent one must never share a line shape, and a rule that is neither must render
  // byte-identically to a deployment that never heard of on.once.
  const line = (t) => renderTriggers({ schedulers: [], triggers: { triggers: [t] } });
  const armed = { type: "issue", action: ["closed"], number: 7, once: true, flow: "deploy", forge: "github", packages: false };
  const spent = { ...armed, disarmed: { at: "2026-08-20T09:00:00Z", jobId: "gh-1" } };

  assert.match(line(armed), /issue {2}action\[closed\] #7 → deploy {2}\[once\]$/m, "armed shows [once]");
  assert.doesNotMatch(line(armed), /\[spent\]/, "and never [spent]");
  assert.match(line(spent), /issue {2}action\[closed\] #7 → deploy {2}\[spent\]$/m, "spent shows [spent]");
  assert.doesNotMatch(line(spent), /\[once\]/, "and never [once] -- the states are mutually exclusive");

  // The close-only pull_request twin carries the same pair.
  const prArmed = { type: "pull_request", action: ["closed"], number: 40, once: true, any: [], all: [], none: [], flow: "archive", forge: "github", packages: false };
  assert.match(line(prArmed), /pull_request {2}action\[closed\] #40 → archive {2}\[once\]$/m);
  const prSpent = { ...prArmed, disarmed: { at: "2026-08-21T10:00:00Z" } };
  assert.match(line(prSpent), /pull_request {2}action\[closed\] #40 → archive {2}\[spent\]$/m);

  // The negative claim: a rule without the fields is byte-identical to its pre-#231 line.
  const standing = { type: "pull_request", action: ["labeled"], any: ["pi:review"], all: [], none: [], flow: "review", packages: false };
  assert.match(line(standing), /pull_request {2}action\[labeled\] any\[pi:review\] → review$/m);
});

test("renderTriggers shows a command trigger as /name in the flow position; flow triggers unchanged", () => {
  // The NAME only (the first space-delimited token), slash-prefixed: the slash marks "dispatches a
  // registered extension command" apart from a flow, and the args stay in the detail view so the line
  // keeps its skimmable width -- the [skills basename] doctrine restated.
  const command = { type: "comment", phrase: "@pi deploy", flow: null, command: "deploy prod --now", packages: false };
  const out = renderTriggers({ schedulers: [], triggers: { triggers: [command] } });
  assert.match(out, /comment {2}"@pi deploy" → \/deploy$/m, "name only, slash-prefixed, in the flow position");

  // A flow trigger renders byte-identically to a deployment that never heard of run.command.
  const flowLine = renderTriggers({ schedulers: [], triggers: { triggers: [{ type: "comment", phrase: "@pi", flow: "fix", packages: false }] } });
  assert.match(flowLine, /comment {2}"@pi" → fix$/m);

  // Neither flow nor command (a degraded display record) keeps the "-" placeholder.
  const neither = renderTriggers({ schedulers: [], triggers: { triggers: [{ ...command, command: null }] } });
  assert.match(neither, /comment {2}"@pi deploy" → -$/m);
});

test("commandSlashLabel is the one /name vocabulary every surface shares (issue #188)", () => {
  // Exported so the list line here, the TUI's target column and the drill-in header cannot drift on
  // what a command trigger is called: three renderings, one token rule.
  assert.equal(commandSlashLabel({ command: "deploy prod --now" }), "/deploy");
  assert.equal(commandSlashLabel({ command: "  wf  run " }), "/wf", "surrounding whitespace never reaches the token");
  assert.equal(commandSlashLabel({ command: "" }), null);
  assert.equal(commandSlashLabel({ flow: "fix" }), null, "a flow trigger has no slash label");
  assert.equal(commandSlashLabel(null), null);
});

test("renderTriggers marks a packages-loading trigger and leaves a declining one unchanged", () => {
  const cron = (packages) => ({ type: "cron", id: "nightly", pattern: "0 3 * * *", folder: "/srv/p", flow: "tidy", packages });
  // `true` is what normalizeTriggerForDisplay yields for a trigger that OMITS run.packages -- the common
  // case under the opt-out polarity, and the one that used to render bare.
  const loading = renderTriggers({ schedulers: [], triggers: { triggers: [cron(true)] } });
  assert.match(loading, /cron {2}nightly {2}0 3 \* \* \* → \/srv\/p\/tidy {2}\[packages\]/, "a loading cron line carries the marker");

  // A trigger that declined must read exactly as it did before the marker existed.
  const declined = renderTriggers({ schedulers: [], triggers: { triggers: [cron(false)] } });
  assert.doesNotMatch(declined, /\[packages\]/);

  // All four kinds carry it -- every kind loads the operator-staged packages unless it declined.
  const all = renderTriggers({
    schedulers: [],
    triggers: {
      triggers: [
        { type: "label", any: ["pi:frontend"], all: [], none: [], flow: "frontend-fix", packages: true },
        { type: "comment", phrase: "@pi", flow: "fix", packages: true },
        { type: "pull_request", action: ["labeled"], any: [], all: [], none: [], flow: "review", packages: true },
      ],
    },
  });
  assert.equal(all.split("[packages]").length - 1, 3, "label, comment and pull_request each show the marker");
});

test("renderTriggers shows a non-default image, and a default-image line is byte-identical", () => {
  const cron = (image) => ({ type: "cron", id: "nightly", pattern: "0 3 * * *", folder: "/srv/p", flow: "tidy", packages: false, image });
  const named = renderTriggers({ schedulers: [], triggers: { triggers: [cron("my-python:1.2.0")] } });
  assert.match(named, /\[image my-python:1\.2\.0\]/, "which image a job runs is which code it runs, so the row says it");

  // The suffix is empty and appended last, so a deployment using no per-trigger images renders exactly as
  // it did before the feature existed.
  const plain = renderTriggers({ schedulers: [], triggers: { triggers: [cron(null)] } });
  assert.doesNotMatch(plain, /\[image/);

  // All four kinds carry it.
  const all = renderTriggers({
    schedulers: [],
    triggers: {
      triggers: [
        { type: "label", any: ["pi:frontend"], all: [], none: [], flow: "frontend-fix", image: "a:1" },
        { type: "comment", phrase: "@pi", flow: "fix", image: "b:1" },
        { type: "pull_request", action: ["labeled"], any: [], all: [], none: [], flow: "review", image: "c:1" },
      ],
    },
  });
  assert.equal(all.split("[image ").length - 1, 3, "label, comment and pull_request each show their image");
});

test("renderTriggers degrades on no schedulers and a missing triggers file", () => {
  const out = renderTriggers({ schedulers: [], triggers: { missing: true } });
  assert.match(out, /none configured/);
  assert.match(out, /triggers file not found/);
});

test("renderTriggers says a file it could not read, in the failure's own code, and never that it has none", () => {
  const out = renderTriggers({ schedulers: [], triggers: { unreadable: "EACCES" } });
  assert.match(out, /\(triggers file could not be read: EACCES\)/);
  assert.doesNotMatch(out, /no triggers|not found/);
});

test("renderTriggers reports an invalid triggers file and an empty list", () => {
  assert.match(renderTriggers({ schedulers: [], triggers: { invalid: "bad" } }), /triggers file invalid: bad/);
  assert.match(renderTriggers({ schedulers: [], triggers: { triggers: [] } }), /\(no triggers\)/);
});

test("renderTriggers reports an unreachable scheduler read", () => {
  assert.match(renderTriggers({ schedulers: { unreachable: "down" }, triggers: { triggers: [] } }), /unreachable \(down\)/);
});

test("renderSettingsView lists every overlay key, unset ones marked", () => {
  const out = renderSettingsView({ path: "/s", overlay: { model: "claude", dailyCap: 5, weeklyCap: 100, softHoldPct: 80, maxTokens: 500000 } });
  assert.match(out, /Settings \(\/s\)/);
  assert.match(out, /model: claude/);
  assert.match(out, /dailyCap: 5/);
  assert.match(out, /weeklyCap: 100/);
  assert.match(out, /softHoldPct: 80/);
  assert.match(out, /maxTokens: 500000/);
  assert.match(out, /provider: \(unset\)/);
  assert.match(out, /monthlyCap: \(unset\)/);
  assert.match(out, /dailyTokenCap: \(unset\)/);
  assert.match(out, /concurrency: \(unset\)/);
});

test("renderSettingsView surfaces invalid overlays", () => {
  assert.match(renderSettingsView({ path: "/s", invalid: "dailyCap must be an integer >= 1" }), /invalid/);
});

test("a non-github forge is badged in the LIST line, and a github one renders byte-identically", () => {
  const gh = { type: "label", any: ["pi:fix"], all: [], none: [], flow: "fix", packages: false, image: null, forge: "github" };
  const gl = { ...gh, forge: "gitlab" };

  // Byte identity is the assertion, not a regex: the whole point is that an existing deployment's panel
  // does not move, and a comparison against the forge-less record proves it exactly.
  const show = (t) => renderTriggers({ schedulers: [], triggers: { triggers: [t] } });
  const { forge: _drop, ...noForge } = gh;
  assert.equal(show(gh), show(noForge), "a github trigger must render exactly as it did before the field existed");

  assert.ok(show(gl).includes("[gitlab]"), "a gitlab trigger must say so -- two forges can select the same label");
  assert.ok(!show(gh).includes("[github]"), "github is the unmarked default");
});

test("a resume-armed trigger is BADGED, and an unarmed one renders byte-identically to before", () => {
  // The failure this guards is the one 0.1.4 shipped a fix for, arriving in a new field: a trigger whose
  // jobs persist the agent's working history to disk rendering identically to one whose jobs do not --
  // no badge and no warning, quiet exactly where the risk is.
  const base = { type: "comment", phrase: "@pi", flow: "fix", packages: false, image: null, forge: "github" };
  const armed = renderTriggers({ schedulers: [], triggers: { triggers: [{ ...base, resume: true }] } });
  assert.match(armed, /\[resume\]/);

  for (const cold of [false, undefined]) {
    const out = renderTriggers({ schedulers: [], triggers: { triggers: [{ ...base, resume: cold }] } });
    assert.equal(out.includes("[resume]"), false, `resume ${JSON.stringify(cold)} must not badge`);
    assert.equal(out, renderTriggers({ schedulers: [], triggers: { triggers: [base] } }), "an unarmed trigger must render byte-identically to a deployment that never heard of this feature");
  }
});

test("the badge is opt-IN -- the opposite polarity to [packages], which is the bug that shipped once", () => {
  // [packages] is `=== true` on an opt-OUT field, so absent means LOADING and the badge is present.
  // [resume] is `=== true` on an opt-IN field, so absent means COLD and the badge is absent. Testing both
  // in one place is what stops the next person from "harmonising" them.
  const t = { type: "label", any: ["x"], all: [], none: [], flow: "f", forge: "github" };
  const neither = renderTriggers({ schedulers: [], triggers: { triggers: [{ ...t, packages: undefined, resume: undefined }] } });
  assert.equal(neither.includes("[resume]"), false, "absent resume is a cold start");
  const both = renderTriggers({ schedulers: [], triggers: { triggers: [{ ...t, packages: true, resume: true }] } });
  assert.match(both, /\[packages\]/);
  assert.match(both, /\[resume\]/);
});

test("renderRuns adds a REPLICA column, and an unreplicated run reads '-' rather than '0'", () => {
  // Derived like CHAIN, and for the same reason: `cell()` would render 0 as "0". The set size rides along
  // because `r2` alone does not say whether a sibling exists -- the two rows need not be adjacent.
  const out = renderRuns([
    { jobId: "j1", target: "o/r#5", flow: "fix", outcome: "completed", turns: 4, replica: 1, replicas: 2, endedAt: "2026-08-01T00:00:00.000Z" },
    { jobId: "j2", target: "o/r#5", flow: "fix", outcome: "completed", turns: 6, replica: 2, replicas: 2, endedAt: "2026-08-01T00:01:00.000Z" },
    { jobId: "j3", target: "o/r#6", flow: "fix", outcome: "completed", turns: 3, endedAt: "2026-08-01T00:02:00.000Z" },
  ]);
  assert.match(out, /REPLICA/);
  assert.match(out, /\br1\/2\b/);
  assert.match(out, /\br2\/2\b/);
  // The third row is the unreplicated one; a "0/..." anywhere would mean the derive leaked a falsy index.
  assert.doesNotMatch(out, /\br0\b/);
});

test("renderWhatIf shows the estimate through fmtCost, and the seeded band verbatim", () => {
  const est = renderWhatIf(
    { class: "estimated", usd: 12.5, perRun: 1.25, coverage: 0.8, excluded: 2, ratesVersion: "1.2.3" },
    { flow: "fix", target: "anthropic/claude-sonnet-4" },
  );
  assert.match(est, /What-if fix @ anthropic\/claude-sonnet-4:/);
  assert.match(est, /~\$12\.50 est\. total · ~\$1\.25 est\. per run/);
  assert.match(est, /coverage 80% of observed runs ledgered · excluded 2 \(no ledger\)/);
  assert.match(est, /rates pi-ai 1\.2\.3/);

  const seeded = renderWhatIf(
    { class: "seeded", low: 0.5, high: 5, note: "unmeasured (OQ-002)" },
    { flow: "new-flow", target: "anthropic/claude-sonnet-4" },
  );
  assert.match(seeded, /~~\$0\.50 seeded to ~~\$5\.00 seeded/, "both band edges keep their seeded class marker");
  assert.match(seeded, /unmeasured \(OQ-002\)/, "the fold's own note rides through verbatim");
});

test("renderTriggers marks a replicating trigger, and an unflagged line is byte-identical", () => {
  // A spend multiplier must not render like a preference -- the same class of badge as [resume], appended
  // last so every existing line is unchanged.
  const label = (replicas) => ({ type: "label", any: ["pi:frontend"], all: [], none: [], flow: "frontend-fix", packages: false, replicas });
  const racing = renderTriggers({ schedulers: [], triggers: { triggers: [label(2)] } });
  assert.match(racing, /\[x2\]/);

  const plain = renderTriggers({ schedulers: [], triggers: { triggers: [label(null)] } });
  assert.doesNotMatch(plain, /\[x/);
  assert.equal(plain, renderTriggers({ schedulers: [], triggers: { triggers: [label(undefined)] } }), "absent and null render the same single-run line");

  // All three webhook kinds carry it; cron can never hold one, so it has nothing to show.
  const all = renderTriggers({
    schedulers: [],
    triggers: {
      triggers: [
        { type: "label", any: ["pi:frontend"], all: [], none: [], flow: "frontend-fix", replicas: 2 },
        { type: "comment", phrase: "@pi", flow: "fix", replicas: 3 },
        { type: "pull_request", action: ["labeled"], any: [], all: [], none: [], flow: "review", replicas: 2 },
      ],
    },
  });
  assert.equal(all.split("[x").length - 1, 3, "label, comment and pull_request each show their count");
});

test("renderScopedLimits shows version 2 dollar windows, a model row's included (PR #549's review)", () => {
  const limits = { limits: [{ scope: "model:openai/gpt-x", day: null, week: null, month: null, concurrent: null, dayUsd: "3.00", weekUsd: null, monthUsd: null }] };
  const out = renderScopedLimits({ limits, scopedBudget: { rows: [{ usdMicros: { day: 1_250_000 } }] } });
  assert.match(out, /model:openai\/gpt-x: day \$1\.25\/\$3\.00/);
  assert.match(renderScopedLimits({ limits }), /day \$-\/\$3\.00/);
});

test("renderScopedLimits takes the counter and the full verdict from the panel's dollar rows by index, and keeps a cap they lack (#507)", () => {
  const limits = { limits: [
    { scope: "acme/web", day: 10, week: null, month: null, concurrent: null, dayUsd: null, weekUsd: null, monthUsd: null },
    { scope: "project:shop", day: null, week: null, month: null, concurrent: null, dayUsd: null, weekUsd: "45.00", monthUsd: null },
    { scope: "model:openai/gpt-x", day: null, week: null, month: null, concurrent: null, dayUsd: "3.00", weekUsd: "80.00", monthUsd: null },
  ] };
  // The panel's own scoped read carries no `usdMicros`; a stale one here must not win over the DOLLAR WINDOWS rows.
  const scopedBudget = { rows: [{ day: 2 }, { usdMicros: { week: 1 } }, {}] };
  const dollars = { rows: [
    { ledger: "deployment", name: null, index: null, window: "week", capMicros: 120_000_000, counterMicros: 5, full: false },
    { ledger: "scope", name: "project:shop", index: 1, window: "week", capMicros: 45_000_000, counterMicros: 6_340_917, full: false },
    { ledger: "model", name: "openai/gpt-x", index: 2, window: "week", capMicros: 80_000_000, counterMicros: 79_000_000, full: true },
  ] };
  assert.equal(renderScopedLimits({ limits, scopedBudget, dollars }), [
    "Scoped limits:",
    "  acme/web: day 2/10",
    "  project:shop: week $6.340917/$45.00",
    "  model:openai/gpt-x: day $-/$3.00 · week $79.00/$80.00 (full)",
  ].join("\n"));
  // The dollar read failed as a whole: every cap stays, every counter is unknown.
  assert.equal(renderScopedLimits({ limits, scopedBudget, dollars: { rows: [], unreachable: "down" } }).split("\n")[3], "  model:openai/gpt-x: day $-/$3.00 · week $-/$80.00");
});

test("renderScopedLimits: rows with used/cap and config-only concurrency; null when nothing configured; invalid degrades", () => {
  const limits = { limits: [{ scope: "acme/web", day: 10, week: 40, month: null, concurrent: 1 }, { scope: "/srv/site", day: null, week: null, month: 60, concurrent: null }] };
  const out = renderScopedLimits({ limits, scopedBudget: { rows: [{ day: 3, week: null }, { month: 12 }] } });
  assert.match(out, /Scoped limits:/);
  assert.match(out, /acme\/web: day 3\/10 · week -\/40 · <=1 at once/, "used/cap, a dash for a failed cell, config-only concurrency");
  assert.match(out, /\/srv\/site: month 12\/60/);
  assert.equal(renderScopedLimits({ limits: { limits: [] } }), null, "nothing configured says nothing (the mutex needs no line)");
  assert.equal(renderScopedLimits({ limits: { missing: true } }), null);
  assert.match(renderScopedLimits({ limits: { invalid: "boom" } }), /file invalid \(boom\)/);
});

test("the status line NAMES the workers when the registry can, and is unchanged when it cannot", () => {
  // `getWorkers()` counts CLIENT LIST rows and degrades to "unknown" where CLIENT SETNAME is unsupported,
  // which is exactly why the registry is authoritative when it answers.
  const withNames = renderStatus({ pausedState: false, counts: { waiting: 0, active: 0, delayed: 0, failed: 0 }, workers: 2, workerNames: ["mini1", "mini2"] });
  assert.match(withNames, /workers: 2 \(mini1, mini2\)/);

  const unnamed = renderStatus({ pausedState: false, counts: { waiting: 0, active: 0, delayed: 0, failed: 0 }, workers: 2 });
  assert.match(unnamed, /workers: 2$/m, "a deployment that declared no names shows exactly what it always did");

  const unknown = renderStatus({ pausedState: false, counts: { waiting: 0, active: 0, delayed: 0, failed: 0 } });
  assert.match(unknown, /workers: unknown/);
});

test("a portfolio cron's plain line ends in [portfolio], the panel row's text; false and absent render alike (#507)", () => {
  const line = (t) => renderTriggers({ schedulers: [], triggers: { triggers: [t] } }).split("\n").find((l) => l.includes("plan-week"));
  const cron = { type: "cron", id: "plan-week", pattern: "0 6 * * 1", folder: "/srv/ops", flow: "portfolio-manager", maxCostUsd: "2" };
  assert.equal(line({ ...cron, portfolio: true }).trim(), "cron  plan-week  0 6 * * 1 → /srv/ops/portfolio-manager  [max $2]  [portfolio]");
  assert.equal(line({ ...cron, portfolio: false }), line(cron), "false is the ordinary line, byte for byte");
  assert.ok(!line(cron).includes("[portfolio]"));
  assert.equal(line({ ...cron, maxCostUsd: "none" }).trim(), "cron  plan-week  0 6 * * 1 → /srv/ops/portfolio-manager  [no dollar limit]", "issue #1456: a lifted cap in words, never $none");
});

test("/dispatch priorities: the history row fits 80 columns, names a host only on a fleet, and the headroom names the total (#507)", () => {
  const M = 1_000_000;
  const envelope = { window: "week", totalMicros: 100 * M, floors: { _other: 0, shop: 10 * M }, defaultWeights: { _other: 0, shop: 1 }, delegation: { enabled: true, writers: ["operator-session", "portfolio-job"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } };
  const state = { planId: "3f9a0c1d2e4b5a67", writer: "operator-session", appliedAt: "2026-10-05T12:00:00.000Z", envelopeDigest: "d", weights: { _other: 0, shop: 1 }, allocations: { _other: 0, shop: 100 * M }, unallocated: 0 };
  const refused = { at: "2026-10-05T12:30:00.000Z", host: "mini1", writer: "operator-session", outcome: "refused", reason: "plan-too-soon", planId: "aaaaaaaaaaaaaaaa" };
  const applied = { at: "2026-10-05T12:00:00.000Z", host: "mini1", writer: "operator-session", outcome: "applied", reason: null, planId: "3f9a0c1d2e4b5a67", clamped: true };
  const text = (log) => renderAllocations({ envelope, digest: "d", alloc: { state, log, spend: { deployment: { micros: 76 * M }, projects: {} } } }).split("\n");
  const one = text([refused, applied]);
  assert.ok(one.includes("  unallocated $0.00 · deployment spent $76.00 of $100.00"), one.join("\n"));
  assert.ok(one.includes("  10-05 12:30  operator-session  aaaaaaaa  refused plan-too-soon"));
  assert.ok(one.includes("  10-05 12:00  operator-session  3f9a0c1d  applied  clamped"));
  const fleet = text([{ ...refused, host: "build-host-number-7" }, applied]);
  const row = "  10-05 12:30  build-hos…  operator-session  aaaaaaaa  refused plan-too-soon";
  assert.ok(fleet.includes(row), fleet.join("\n"));
  assert.ok(fleet.includes("  10-05 12:00  mini1  operator-session  3f9a0c1d  applied  clamped"));
  assert.ok(row.length <= 80, "the widest common row, on a fleet, fits 80 columns");
  const odd = text([{ ...refused, at: "yesterday, roughly at noon" }]);
  assert.ok(odd.includes("  yesterday,   operator-session  aaaaaaaa  refused plan-too-soon"), "an instant that is not ISO is cut, never parsed");
  // The plan line is the panel's, and fits 80 with the longest writer; clamped is a line of its own.
  const clamped = renderAllocations({ envelope, digest: "d", alloc: { state: { ...state, writer: "operator-revert", validUntil: "2026-10-19T12:00:00.000Z", clamped: true }, log: [], spend: {} } }).split("\n");
  const plan = "plan 3f9a0c1d2e4b5a67 · operator-revert · 10-05 12:00 · until 2026-10-19";
  assert.ok(clamped.includes(plan) && clamped[clamped.indexOf(plan) + 1] === "  clamped by the step", clamped.join("\n"));
  assert.ok(plan.length <= 80);
  // Where the reason is too long for a line, the plan id still stands before it.
  const outside = text([{ at: "2026-10-05T13:00:00.000Z", host: "mini1", writer: "envelope-change", outcome: "envelope-changed-externally", reason: "envelope-mismatch", planId: "3f9a0c1d2e4b5a67" }]);
  assert.ok(outside.includes("  10-05 13:00  envelope-change  3f9a0c1d  envelope-changed-externally envelope-mismatch"));
});

test("/dispatch priorities shows - for a negative counter instead of throwing (#507)", () => {
  const M = 1_000_000;
  const envelope = { window: "week", totalMicros: 100 * M, floors: { shop: 10 * M }, defaultWeights: { shop: 1 }, delegation: { enabled: false } };
  const state = { planId: null, writer: "default", appliedAt: "2026-10-05T12:00:00.000Z", envelopeDigest: "d", weights: { shop: 1 }, allocations: { shop: 100 * M }, unallocated: 0 };
  const lines = renderAllocations({ envelope, digest: "d", alloc: { state, log: [], spend: { deployment: { micros: -5 }, projects: { shop: { micros: -1 } } } } }).split("\n");
  assert.ok(lines.includes("  unallocated $0.00 · deployment spent - of $100.00"), lines.join("\n"));
  assert.ok(lines.some((l) => /^ {2}shop +floor \$10\.00 +weight 1 +allocation \$100\.00 +spent -$/.test(l)), lines.join("\n"));
});

test("renderTriggers names a trigger's MCP servers on every kind, and nothing for one that names none (REQ-MCP-OPERATOR-SERVERS)", () => {
  const out = renderTriggers({
    schedulers: [],
    triggers: { triggers: [
      { type: "cron", id: "n", pattern: "0 3 * * *", folder: "/p", flow: "f", mcp: ["docs", "files"] },
      { type: "label", any: ["bug"], all: [], none: [], flow: "fix", forge: "github", mcp: ["docs"] },
      { type: "comment", phrase: "@pi", flow: "fix", forge: "github" },
    ] },
  });
  const lines = out.split("\n");
  assert.match(lines.find((l) => l.includes("cron")), /\[mcp docs, files\]/);
  assert.match(lines.find((l) => l.includes("bug")), /\[mcp docs\]/);
  assert.doesNotMatch(lines.find((l) => l.includes("@pi")), /\[mcp/);
});
