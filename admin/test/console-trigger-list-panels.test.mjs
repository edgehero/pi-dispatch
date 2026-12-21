import { readFileSync } from "node:fs";
import { TRIGGERS_CSS } from "../src/console/triggers-css.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { triggerCheckAnswer, triggerListGolden } from "./helpers/trigger-list-goldens.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { cronWords } from "../src/console/panels/automation.mjs";

// The Triggers list (#750), since issue #1359 the Automations list (the WorkAutomations card): its rules' rows, the week and the
// line under the filters, over the real page loader, the Triggers list's own reader (`triggerListOf`) and the event checker.

const text = (markup) => cardText(markup);
const panel = (page, id) => { const doc = cardDocument(page); return doc.within(doc.byId.get(id)); };
/** The groups of the list, by their heading, each its markup up to the next. */
const group = (page, heading) => {
  const list = panel(page, "p-wau-list");
  const at = list.indexOf(`<h3 class="wf-h3">${heading}</h3>`);
  if (at < 0) return "";
  const next = list.indexOf('<div class="wf-autog">', at);
  return list.slice(at, next < 0 ? list.length : next);
};

test("list uses actual schedule and saved-row facts, not the card's sample totals", async () => {
  const page = await triggerListGolden();
  const github = group(page, "On GitHub");
  assert.match(github, /\/automation\/triggers\/2"/);
  assert.match(github, /\/automation\/triggers\/3"/);
  assert.match(text(github), /This week at least 1 start/);
  assert.match(text(github), /gh-list completed/);
  assert.match(text(panel(page, "p-wau-count")), /4 can start work ?, 0 cannot now\. Next: tidy \(Trigger 1\), .* This week: at least 1 started/);
  assert.ok(!page.includes("PRIVATE TASK CANARY"));
  const unknown = await triggerListGolden({ state: "history-unknown", role: "viewer" });
  assert.match(text(group(unknown, "On GitHub")), /Last run not known: the run history was not read/);
  assert.ok(!text(group(unknown, "On GitHub")).includes("0 runs"));
});

test("a schedule's sentence is the pattern a person would say, and any other pattern as it is written", () => {
  assert.equal(cronWords("0 3 * * *", "UTC"), "Every night at 03:00 UTC");
  assert.equal(cronWords("0 6 * * *", "Etc/UTC"), "Every day at 06:00 UTC");
  assert.equal(cronWords("30 9 * * 1-5", "Europe/Amsterdam"), "Every weekday at 09:30 Europe/Amsterdam");
  assert.equal(cronWords("0 6 * * 1", null), "Every Monday at 06:00 on its machine's clock");
  assert.equal(cronWords("0 0 6 * * 0", "UTC"), "Every Sunday at 06:00 UTC", "six fields, a whole minute");
  for (const other of ["*/5 * * * *", "0 3 1 * *", "0 3 * 6 *", "0 3,15 * * *", "15 0 3 * * *", "nonsense"]) assert.equal(cronWords(other, "UTC"), null, other);
});

test("missing owning zone keeps published next fire but never invents a full set of future dots", async () => {
  const known = await triggerListGolden();
  const unknown = await triggerListGolden({ state: "zone-unknown" });
  const circles = (page) => [...panel(page, "p-wau-week").matchAll(/class="aw-next"/g)].length;
  assert.ok(circles(known) > circles(unknown));
  assert.equal(circles(unknown), 1, "one independently published next instant survives, no host zone is guessed");
  assert.match(text(panel(unknown, "p-wau-week")), /timezone/);
});

test("viewer and deployment read-only retain facts/check but cannot add, edit or switch", async () => {
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) {
    const page = await triggerListGolden(opts);
    assert.ok(!page.includes('href="/automation/triggers/new"'), "no New automation and no form to fill in");
    assert.ok(!/data-action="trigger-(?:add|edit|delete|fire|off|on|arm)"/.test(page));
    assert.equal(panel(page, "p-wau-ask"), '<section id="p-wau-ask" data-panel></section>', "the sentence box is an operator's on a console that takes changes");
    assert.match(page, /href="\/automation\/check"/, "Check an event stays");
    // The state is read as a word and its glyph, as Spent is: nothing that looks like a switch where none can be pressed.
    assert.ok(!page.includes('class="wf-sw'), "no switch drawn");
    assert.match(panel(page, "p-wau-list"), /<span class="wf-auto__x tone-ok"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-play"><\/use><\/svg><small>On<\/small><\/span>/);
  }
  assert.match(text(panel(await triggerListGolden({ role: "viewer" }), "p-wau-viewer")), /Viewer\. You read every automation.* Stays every rule .* Held back New automation, the switches/);
  assert.match(text(panel(await triggerListGolden({ readOnly: true }), "p-wau-viewer")), /On a read-only console Every row, the week and the starters, with no switch, no button and no form\. The event check stays\./);
});

test("the check's answer comes from the receiver-backed evaluator, including counterexamples and safe refusals", async () => {
  const matched = await triggerCheckAnswer("match");
  const unmatched = await triggerCheckAnswer("no-match");
  const invalid = await triggerCheckAnswer("invalid");
  assert.match(text(matched), /Rule 2 would match with flow fix/);
  assert.match(text(matched), /not a promise.*paid job/);
  assert.match(text(unmatched), /No rule would match this description/);
  assert.ok(!unmatched.includes("Rule 2 would match"));
  assert.match(text(invalid), /The event could not be checked/);
  assert.ok(!invalid.includes("unsupported"), "refusal never quotes the invalid request");
  assert.match(text(await triggerCheckAnswer("meets")), /would match/);
});

test("kind filters change actual rule membership while the line under them stays the whole list's", async () => {
  const all = await triggerListGolden();
  const schedules = await triggerListGolden({ kind: "schedule" });
  const list = panel(schedules, "p-wau-list");
  assert.match(list, /\/automation\/triggers\/1"/);
  assert.ok(!list.includes("/automation/triggers/2"));
  assert.equal(group(schedules, "On GitHub"), "", "no forge group under On a schedule");
  assert.equal(text(panel(schedules, "p-wau-count")), text(panel(all, "p-wau-count")), "filters narrow the list, never what the line counts");
  assert.match(schedules, /href="\/automation\?kind=schedule" aria-current="page"/);
  assert.match(schedules, /href="\/automation\?kind=forge"/);
});

test("rule chips reflect selected capabilities and escape every configured string", async () => {
  const page = await triggerListGolden({ extraTriggers: [{ index: 7, type: "comment", forge: "forgejo", phrase: '<img src=x onerror="unsafe">', flow: "safe-flow", model: '<script>unsafe</script>', backend: "openshell", resume: true, steer: true, awaitInput: true, recover: true, secrets: 2, secretBundle: false, mcp: ["search"], instructions: true }] });
  const forgejo = group(page, "On Forgejo");
  for (const phrase of ["venue openshell", "keeps a session", "may wait for a person", "takes messages", "recovers a lost run", "2 secret variables", "no project secret bundle", "MCP: search", "standing instructions"]) assert.ok(text(forgejo).includes(phrase), phrase);
  assert.ok(!forgejo.includes('<img src=x') && !forgejo.includes('<script>unsafe'));
  assert.ok(text(forgejo).includes('<img src=x onerror="unsafe">'), "configured text remains visible as text");
  assert.ok(!text(group(page, "On GitHub")).includes("venue openshell"), "capabilities do not bleed between rules");
});

test("the week's marks and key tell runs, starts to come, refused starts and the pause windows apart", async () => {
  const page = await triggerListGolden();
  const week = panel(page, "p-wau-week");
  assert.equal([...week.matchAll(/class="aw-ran"/g)].length, 0, "forge history never fabricates schedule runs");
  assert.ok([...week.matchAll(/class="aw-next"/g)].length > 1);
  assert.match(week, /class="aw-now"/);
  assert.match(week, /class="aw-quiet"/);
  for (const phrase of ["The next 7 days", "ran", "will start", "refused", "quiet", "Quiet: acme/web", "forge tasks only", "rule 1, daily at 03:00"]) assert.ok(text(week).includes(phrase), phrase);
  assert.match(week, /<title>[A-Z][a-z]{2} 03:00 UTC: will start<\/title>/);
});

test("a start a pause window holds stands where the window ends, and one held past the week is not drawn", async () => {
  const week = panel(await triggerListGolden({ state: "held", whole: true }), "p-wau-week");
  assert.match(week, /<title>[A-Z][a-z]{2} 04:00 UTC, held from 03:00: will start<\/title>/);
  assert.doesNotMatch(week, /<title>[A-Z][a-z]{2} 03:00 UTC: will start<\/title>/, "no 03:00 start of the folder's schedule stands");
  assert.match(text(week), /Quiet: \.\.\.\/web schedules in its folder/);
  // Two windows that together cover every hour: no start of the schedule is in view, and what never takes effect says why.
  const never = await triggerListGolden({ state: "no-open-hour", whole: true });
  assert.equal([...panel(never, "p-wau-week").matchAll(/class="aw-next"/g)].length, 0);
  assert.match(text(panel(never, "p-wau-never")), /No open hour in the week The folder web starts nothing: its 2 pause windows together cover the whole week\./);
});

test("a roadmap that drives is a learning automation, in shadow until its drive switch is on, and not known where it was not read", async () => {
  const page = await triggerListGolden({ state: "drive", whole: true });
  assert.match(text(group(page, "Learning")), /1 that learn, or work in steps 1 in shadow web roadmap web When a Now slot on web's roadmap frees, pi would start the next item\. not known Shadow/);
  assert.match(group(page, "Learning"), /href="\/projects\/web\/roadmap"/);
  // Its switch on: it starts the next item, and is one of those that can start work.
  const on = await triggerListGolden({ state: "drive-on", whole: true });
  assert.match(text(group(on, "Learning")), /1 on web roadmap web When a Now slot on web's roadmap frees, pi starts the next item\. not known On/);
  assert.match(text(panel(on, "p-wau-count")), /^5 can start work ?, 0 cannot now\./);
  // Its switch not read: never On, whatever the failed read carried, and not one that can start.
  const unread = await triggerListGolden({ state: "drive-unread", whole: true });
  assert.match(text(group(unread, "Learning")), /web roadmap web When a Now slot on web's roadmap frees, pi would start the next item\. not known Not known/);
  assert.doesNotMatch(text(group(unread, "Learning")), / On /);
  assert.match(text(panel(unread, "p-wau-count")), /^4 can start work ?, 1 cannot now\./);
});

test("a watch rule's row has the switch every rule has, a form of one press held to the entry the page drew", async () => {
  const watch = { index: 4, type: "watch", id: "shop-5xx", source: "sentry:shop", flow: "triage", mode: "flow" };
  const page = await triggerListGolden({ whole: true, extraTriggers: [watch] });
  const row = group(page, "Watching");
  assert.match(text(row), /shop-5xx When sentry:shop reports something, pi looks into it with triage \. not known On Rule 5/);
  assert.match(row, /<form class="act" data-action="trigger-off" data-at-once autocomplete="off"><input type="hidden" name="index" value="4" data-type="int"><input type="hidden" name="pageDigest" value="[0-9a-f]{64}"><button class="wf-sw wf-sw--on" type="submit" role="switch" aria-checked="true" aria-label="shop-5xx">/);
  // A viewer reads the same state with nothing to press.
  const viewer = group(await triggerListGolden({ role: "viewer", whole: true, extraTriggers: [watch] }), "Watching");
  assert.doesNotMatch(viewer, /<form|wf-sw/);
  assert.match(text(viewer), /shop-5xx .* On Rule 5/);
});

test("where a schedule runs: its machines, not published where none has published it, and nowhere while it is off", async () => {
  const where = (page, name) => /Where ([a-z ,]+?) (?:Last run|Who may start it)/.exec(text(group(page, "On a schedule")).slice(text(group(page, "On a schedule")).indexOf(name)))?.[1];
  assert.equal(where(await triggerListGolden({ whole: true }), "tidy"), "not published");
  assert.equal(where(await triggerListGolden({ state: "machines-differ", whole: true }), "tidy"), "not published");
  assert.equal(where(await triggerListGolden({ state: "off", whole: true }), "Tidy the site folder"), "not scheduled on any machine");
  assert.match(text(group(await triggerListGolden({ whole: true }), "On GitHub")), /Where any machine/, "a forge rule runs on any machine");
});

test("a council and a merge grant start nothing by themselves: neither can nor cannot start work, and the line says what they are", async () => {
  const { normalizeTriggerForDisplay } = await import("../src/read-model.mjs");
  const grant = { mode: "shadow", from: ["label"], paths: ["docs/**"], maxFiles: 5, maxLines: 200 };
  const merging = { ...normalizeTriggerForDisplay({ on: { type: "label", any: ["ship"] }, run: { kind: "github", flow: "fix", mayMerge: true, mergeGrant: grant } }), index: 4 };
  assert.equal(merging.mergeGrant?.mode, "shadow", "the display carries the grant");
  const page = await triggerListGolden({ whole: true, extraTriggers: [merging] });
  assert.match(text(group(page, "Learning")), /, merging/);
  assert.match(text(panel(page, "p-wau-count")), /^5 can start work ?, 0 cannot now\. 1 merge grant starts nothing by itself\. Next:/);
});

test("Triggers stylesheet is byte-identical to its published generator source", () => {
  const source = readFileSync(new URL("../../design/tools/triggers_controls.py", import.meta.url), "utf8");
  const pasted = /^TRIGGERS_CSS = """([^]*?)"""/m.exec(source);
  assert.ok(pasted, "one literal stylesheet in the published source");
  assert.equal(TRIGGERS_CSS, pasted[1]);
});

test("an empty history: unknown where a side of it was not read, a floor where it was cut, and 0 where it was read (issue #988)", async () => {
  // A side of the history unread: a rule's zero is not known, and neither is its spend.
  const unread = await triggerListGolden({ recordsOverride: [], coverage: { partial: true } });
  const unreadRules = text(group(unread, "On GitHub"));
  assert.match(unreadRules, /This week not known/);
  assert.match(unreadRules, /30 days not known/);
  assert.ok(!unreadRules.includes("at least 0") && !unreadRules.includes("$0"));
  assert.match(text(panel(unread, "p-wau-count")), /This week: not known\./);
  // Read, and cut at a bound: what was kept holds none, which is a floor and not a count.
  const cut = await triggerListGolden({ recordsOverride: [], coverage: { truncated: true } });
  assert.match(text(group(cut, "On GitHub")), /This week at least 0 starts, \$0(?:\.00)?, partly metered .* 30 days at least 0 runs/);
  assert.match(text(panel(cut, "p-wau-count")), /This week: at least 0 started, .*: the run history was not read whole\./);
  // Read whole, which is the caller's word (`coverage.whole`): a zero is 0.
  for (const coverage of [{ whole: true }, { whole: true, complete: false }]) {
    const read = await triggerListGolden({ recordsOverride: [], coverage });
    assert.match(text(group(read, "On GitHub")), /This week 0 starts, \$0(?:\.00)? paid .* 30 days 0 runs/, JSON.stringify(coverage));
    assert.ok(!/not known|at least/.test(text(panel(read, "p-wau-count"))), JSON.stringify(coverage));
  }
  // One run, and its noun agrees: "at least 1 start", never "1 starts".
  const one = text(group(await triggerListGolden(), "On GitHub"));
  assert.match(one, /at least 1 start,/);
  assert.ok(!/\b1 starts\b/.test(one));
});

test("label conjunctions remain complete and PR selectors apply only to labeled deliveries", async () => {
  for (const type of ["label", "pull_request"]) {
    const page = await triggerListGolden({ extraTriggers: [{ index: 8, type, forge: "forgejo", flow: "review", any: ["alternative-a"], all: ["required-b"], none: ["excluded-c"], ...(type === "pull_request" ? { action: ["opened", "labeled", "review_submitted"] } : {}) }] });
    const shown = text(group(page, "On Forgejo"));
    assert.match(shown, /labelled alternative-a , and with required-b , and not excluded-c/);
    assert.ok(!shown.includes("alternative-a or required-b"));
    if (type === "pull_request") {
      assert.match(shown, /When a pull request opens, is labelled or gets a review \(a label delivery only where it is labelled/);
    } else assert.match(shown, /When an issue is labelled alternative-a/);
  }
});

test("long names, labels, phrases and folders wrap in their rows: every word whole, nothing pushed aside", async () => {
  const page = await triggerListGolden({ state: "long-names", whole: true });
  for (const said of ["Tidy every documentation folder before each nightly release", "pi:frontend-design-system-tokens-and-the-components-that-use-them", "@pi-please-look-at-this-comment-and-do-what-it-asks-of-you-today"]) assert.ok(text(panel(page, "p-wau-list")).includes(said), said);
  // The week's lane label is HTML as wide as its lanes, which the browser cuts where the panel ends (`.aw-lab`): the page sends it
  // whole, never cut by a count of characters, and says it whole in its title and in the svg's own label.
  const week = panel(page, "p-wau-week");
  assert.match(week, /<foreignObject x="0" y="2" width="100%" height="16"><div class="aw-lab" title="Tidy every documentation folder before each nightly release, rule 1, daily at 03:00"><b>Tidy every documentation folder before each nightly release<\/b><span>rule 1, daily at 03:00<\/span><\/div><\/foreignObject>/);
  assert.doesNotMatch(week, /…/, "nothing is cut on the server");
  assert.match(week, /aria-label="The next 7 days in UTC\. Tidy every documentation folder before each nightly release, rule 1, daily at 03:00:/);
  // The second lane sits 42 px under the first, as the card draws them.
  assert.match(panel(await triggerListGolden({ whole: true }), "p-wau-week"), /<foreignObject x="0" y="2" width="100%" height="16"><div class="aw-lab" title="tidy \(Trigger 1\), rule 1, daily at 03:00"><b>tidy \(Trigger 1\)<\/b><span>rule 1, daily at 03:00<\/span><\/div><\/foreignObject><foreignObject x="0" y="44" /);
});

test("what never takes effect stands on the list only where the files prove it, with the way to change it", async () => {
  const page = await triggerListGolden({ state: "never", whole: true });
  assert.match(text(panel(page, "p-wau-never")), /Never takes effect 1 An earlier rule always takes it Rule 5 never starts: rule 2 is earlier and takes every issue labelled go\. Open rule 5/);
  assert.match(panel(page, "p-wau-list"), /class="mk mk--fix" role="img" aria-label="Needs a fix" title="Needs a fix">.*?fix \(Trigger 5\)/s, "its row says it needs a fix");
  // Opening a rule changes nothing: its button has no edit glyph.
  assert.match(panel(page, "p-wau-never"), /<a class="btn btn--sm" href="\/automation\/triggers\/5">Open rule 5<\/a>/);
  // The rule that causes it, rule 2, does take effect: only the rule a note is about is marked.
  assert.equal([...panel(page, "p-wau-list").matchAll(/class="mk mk--fix"/g)].length, 1);
  // A viewer reads the same notes with no way to change them.
  const viewer = panel(await triggerListGolden({ role: "viewer", state: "never", whole: true }), "p-wau-never");
  assert.match(text(viewer), /An earlier rule always takes it Rule 5 never starts/);
  assert.doesNotMatch(viewer, /class="btn|<form/);
  assert.equal(panel(await triggerListGolden({ whole: true }), "p-wau-never"), '<section id="p-wau-never" data-panel></section>', "nothing proven, no card");
});

test("pause windows over everything that cover the whole week: every rule says it never takes effect, and none is next (#1325)", async () => {
  const page = await triggerListGolden({ state: "closed-week", whole: true });
  assert.match(text(panel(page, "p-wau-never")), /No open hour in the week Nothing starts anywhere: the 2 pause windows together cover the whole week\./);
  const list = panel(page, "p-wau-list");
  assert.equal([...list.matchAll(/class="wf-auto[ "]/g)].length, 4);
  assert.equal([...list.matchAll(/class="mk mk--fix"/g)].length, 4, "every rule of the scope is marked, not its first alone");
  assert.equal(text(panel(page, "p-wau-count")), "0 can start work , 4 cannot now. This week: 1 started, $0.01 paid.");
});

test("what waits for a person is counted on the automation it came from, and Needs you narrows the list to them (#1462)", async () => {
  const page = await triggerListGolden({ state: "needs", kind: "needs", whole: true });
  assert.match(text(panel(page, "p-wau-kinds")), /Needs you 1 All 4/);
  const list = panel(page, "p-wau-list");
  assert.match(text(list), /fix \(Trigger 2\) 1 needs you When an issue is labelled go/);
  assert.equal([...list.matchAll(/class="wf-auto[ "]/g)].length, 1, "Needs you holds the one that waits");
  assert.match(list, /class="mk mk--ask" role="img" aria-label="Asks you"/);
  assert.match(list, /class="badge tone-parked" href="\/parked"/);
  // A wait check that answers unreadably names its rule by its row and holds no run: it is counted on that rule.
  const unclear = await triggerListGolden({ state: "wait-unclear", whole: true });
  assert.match(text(panel(unclear, "p-wau-kinds")), /Needs you 1 All 4/);
  assert.match(text(group(unclear, "On GitHub")), /fix \(Trigger 2\) 1 needs you When an issue is labelled go/);
  // An always-on automation's question is counted on it, by its name.
  const asks = await triggerListGolden({ state: "resident-asks", whole: true });
  assert.match(text(panel(asks, "p-wau-kinds")), /Needs you 1 All 5 .* Always on 1/);
  assert.match(text(group(asks, "Always on")), /triage 1 needs you Always on: Sorts new issues/);
  assert.match(group(asks, "Always on"), /class="mk mk--ask"/);
});
