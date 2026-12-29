import { readFileSync } from "node:fs";
import { TRIGGERS_CSS } from "../src/console/triggers-css.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { triggerCheckAnswer, triggerListGolden } from "./helpers/trigger-list-goldens.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { POOLS_ENTRIES } from "./helpers/pools-goldens.mjs";
import { automationsStory } from "./helpers/automations-goldens.mjs";
import { cronWords } from "../src/console/panels/automation.mjs";

// Automations (#750, #1359, since issue #1710 the WorkAutomationsCalm card): what needs a look, the one list, what they draw from, the
// week and a new one, over the real page loader, the list's own reader (`triggerListOf`) and the event checker.

const text = (markup) => cardText(markup);
const panel = (page, id) => { const doc = cardDocument(page); return doc.within(doc.byId.get(id)); };
const EMPTY = (id) => `<section id="${id}" data-panel></section>`;
/** The lines of the list, each its markup, in the order they stand. */
const lines = (page) => panel(page, "p-wac-list").split(/<li(?: class="au--off")?>/).slice(1).filter((l) => l.includes('class="au-o"'));
const line = (page, name) => lines(page).find((l) => l.includes(`<b>${name}</b>`)) ?? "";
const names = (page) => lines(page).map((l) => /<summary><b>([^<]*)</.exec(l)[1]);
const dots = (l) => /aria-label="Last 7 runs: ([^"]*)"/.exec(l)?.[1].split(", ") ?? null;
/** The days of one line of the week, in words. */
const days = (page, name) => [...(panel(page, "p-wac-week").split("<li").find((l) => l.includes(`<span>${name}</span>`)) ?? "").matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]);

test("a line is its switch, its sentence, its project, what it draws from and its last seven runs, and opens in place", async () => {
  const page = await triggerListGolden({ whole: true });
  const fix = line(page, "fix (Trigger 2)");
  assert.match(text(fix), /^fix \(Trigger 2\) When an issue is labelled go , pi runs fix/);
  assert.deepEqual(dots(fix), ["went well", ...Array(6).fill("no run")]);
  assert.match(text(fix), /Starts When an issue is labelled go Does pi runs fix Draws from The usual model May cost the deployment's limit, if it has one Who may start it .* Where any machine This week 1 start, \$0\.01 paid Last run .*, went well 30 days 1 run .*Rule 2 /);
  for (const [label, href] of [["Open", "/automation/triggers/2"], ["Edit", "/automation/triggers/2/edit#p-waec-top"], ["Start now", "/automation/triggers/2/history#p-wahc-line"]]) assert.ok(fix.includes(`href="${href}"`), label);
  assert.match(line(page, "tidy (Trigger 1)"), /href="\/automation\/triggers\/1\/history#wahc-schedule"/, "a schedule is started from its own form");
  assert.equal(names(page)[0], "fix (Trigger 2)", "the one used last stands on top");
  assert.ok(!page.includes("PRIVATE TASK CANARY"));
});

test("a history that was not read has no dots, and one that was cut never says a run did not happen", async () => {
  const unknown = line(await triggerListGolden({ state: "history-unknown", role: "viewer" }), "fix (Trigger 2)");
  assert.equal(dots(unknown), null);
  assert.match(text(unknown), /This week not known Last run not known: the run history was not read 30 days not known .*not known$/);
  const cut = await triggerListGolden();
  assert.deepEqual(dots(line(cut, "fix (Trigger 2)")), ["went well", ...Array(6).fill("not known")]);
  assert.match(text(line(cut, "fix (Trigger 3)")), /Last run not known/);
  assert.match(text(panel(await triggerListGolden({ coverage: { partial: true } }), "p-wac-list")), /A run may be missing from the dots and the counts: [^.]+\./);
  const whole = await triggerListGolden({ recordsOverride: [], coverage: { whole: true } });
  assert.deepEqual(dots(line(whole, "fix (Trigger 2)")), Array(7).fill("no run"));
  assert.match(text(line(whole, "fix (Trigger 2)")), /Last run none in 30 days/);
});

test("a schedule's sentence is the pattern a person would say, and any other pattern as it is written", () => {
  assert.equal(cronWords("0 3 * * *", "UTC"), "Every night at 03:00 UTC");
  assert.equal(cronWords("0 6 * * *", "Etc/UTC"), "Every day at 06:00 UTC");
  assert.equal(cronWords("30 9 * * 1-5", "Europe/Amsterdam"), "Every weekday at 09:30 Europe/Amsterdam");
  assert.equal(cronWords("0 6 * * 1", null), "Every Monday at 06:00 on its machine's clock");
  assert.equal(cronWords("0 0 6 * * 0", "UTC"), "Every Sunday at 06:00 UTC", "six fields, a whole minute");
  for (const other of ["*/5 * * * *", "0 3 1 * *", "0 3 * 6 *", "0 3,15 * * *", "15 0 3 * * *", "nonsense"]) assert.equal(cronWords(other, "UTC"), null, other);
});

test("a week without its machine's timezone keeps the one start that was published and says the rest is not known", async () => {
  const known = days(await triggerListGolden(), "tidy (Trigger 1)"), unknown = await triggerListGolden({ state: "zone-unknown" });
  assert.equal(known.length, 7);
  assert.ok(known.filter((d) => /: will start 03:00$/.test(d)).length > 5, known.join("; "));
  const said = days(unknown, "tidy (Trigger 1)");
  assert.equal(said.filter((d) => d.includes("will start")).length, 1, "no host zone is guessed");
  assert.equal(said.filter((d) => d.endsWith(": not known")).length, 6, "and no day is drawn as a day without a start");
  assert.match(text(panel(unknown, "p-wac-week")), /timezone/);
});

test("a viewer and a read-only console read every line and can press no switch", async () => {
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) {
    const page = await triggerListGolden({ ...opts, state: "off", whole: true });
    assert.ok(!page.includes('href="/automation/triggers/new"'), "no New automation and no form to fill in");
    assert.ok(!/data-action="(?:trigger|resident)-/.test(page), "no form of any action");
    assert.ok(!page.includes("data-chat-say"), "and no sentence to draft");
    assert.equal(lines(page).length, 4);
    assert.equal([...panel(page, "p-wac-list").matchAll(/role="switch"/g)].length, 0, "what stands there is no control");
    assert.match(page, /href="\/automation\/check"/, "Check an event stays");
  }
  const operator = await triggerListGolden({ state: "off", whole: true });
  assert.match(line(operator, "Tidy the site folder"), /<form class="act" data-action="trigger-on" data-at-once/);
  assert.match(line(operator, "Fix frontend issues"), /<form class="act" data-action="trigger-off" data-at-once/);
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

test("a filter narrows the list and never what the filters count; a kind that was not read has no number", async () => {
  const page = await triggerListGolden({ kind: "schedule", whole: true });
  assert.deepEqual(names(page), ["tidy (Trigger 1)"]);
  assert.match(text(panel(page, "p-wac-list")), /^What starts pi All 4 Needs you On the forge 3 On a schedule 1 /);
  assert.match(page, /href="\/automation\?kind=schedule#p-wac-list" aria-current="page"/);
  assert.match(page, /href="\/automation\?kind=forge#p-wac-list"/);
  const unread = panel(await triggerListGolden({ state: "residents-unread", whole: true }), "p-wac-list");
  assert.match(text(unread), /^What starts pi All Needs you On the forge 3 On a schedule 1 Always on Learning /, "All has no number either, and both kinds keep their filter");
  assert.match(text(unread), /always-on automations could not be read/);
  assert.match(text(unread), /learning automations could not be read/);
});

test("the projects are a list that goes to the page of one, and keeps the kind that is chosen", async () => {
  const page = await automationsStory({ query: { kind: "forge" } })();
  const pick = /<select class="wf-box wf-box--sm" data-goes aria-label="Project">(.*?)<\/select>/.exec(page)[1];
  assert.match(pick, /<option value="\/automation\?kind=forge">Every project<\/option>/);
  assert.match(pick, /<option value="\/automation\?kind=forge&amp;project=ops">ops<\/option>/);
  assert.match(await automationsStory({ query: { project: "ops" } })(), /<option value="\/automation\?project=ops" selected>ops<\/option>/);
  assert.deepEqual(names(await automationsStory({ query: { project: "ops" } })()), ["Tidy the site folder"]);
});

test("a line says what a rule may do and escapes every configured string", async () => {
  const page = await triggerListGolden({ extraTriggers: [{ index: 7, type: "comment", forge: "forgejo", phrase: '<img src=x onerror="unsafe">', flow: "safe-flow", model: '<script>unsafe</script>', backend: "openshell", resume: true, steer: true, awaitInput: true, recover: true, secrets: 2, secretBundle: false, mcp: ["search"], instructions: true }] });
  const forgejo = lines(page).find((l) => l.includes("venue openshell"));
  for (const phrase of ["venue openshell", "keeps a session", "may wait for a person", "takes messages", "recovers a lost run", "2 secret variables", "no project secret bundle", "MCP: search", "standing instructions"]) assert.ok(text(forgejo).includes(phrase), phrase);
  assert.ok(!page.includes("<img src=x") && !page.includes("<script>unsafe"));
  assert.ok(text(forgejo).includes('<img src=x onerror="unsafe">'), "configured text remains visible as text");
  assert.ok(!text(line(page, "fix (Trigger 2)")).includes("venue openshell"), "and no rule shows another's");
});

test("a rule's own cap is what its line says it may cost, however the file writes it", async () => {
  const page = await automationsStory()();
  assert.match(text(line(page, "Fix api issues")), /May cost \$2\.00 a run/, "the file holds it as text");
  assert.match(text(line(page, "Tidy the site folder")), /May cost no limit of its own/);
  assert.match(text(line(page, "Docs nightly")), /May cost the deployment's limit, if it has one/);
});

test("a start that quiet hours hold stands where they end, and one held past the week is not drawn", async () => {
  const held = await triggerListGolden({ state: "held", whole: true });
  assert.ok(days(held, "tidy (Trigger 1)").some((d) => d.endsWith("will start 04:00")));
  assert.ok(!days(held, "tidy (Trigger 1)").some((d) => d.includes("03:00")), "no 03:00 start of the folder's schedule stands");
  assert.ok(days(held, ".../web is quiet").every((d) => d.endsWith(": quiet 02:00 to 04:00")));
  // An agent reads a folder by its last name alone, which two folders may share: whether the window moves the start is not known, and it says so.
  const agent = await triggerListGolden({ state: "held", whole: true, role: "agent" });
  assert.ok(days(agent, "tidy (Trigger 1)").every((d) => /: (?:not known .*|nothing)$/.test(d)), days(agent, "tidy (Trigger 1)").join("; "));
  assert.match(text(panel(agent, "p-wac-week")), /What the quiet hours are over is not in this read, so whether a start waits is not known\./);
  // Two windows that together cover every hour: no start is in view, and Needs a look says why.
  const never = await triggerListGolden({ state: "no-open-hour", whole: true });
  assert.ok(days(never, "tidy (Trigger 1)").every((d) => d.endsWith(": nothing")));
  assert.match(text(panel(never, "p-wac-look")), /The folder web starts nothing: its 2 pause windows together cover the whole week\. .*Change quiet hours/);
  assert.match(panel(never, "p-wac-look"), /<a class="btn btn--sm" href="\/settings[^"]*#p-wdfc-xwin">Change quiet hours<\/a>/);
});

test("while quiet hours hold a rule its line says until when, and its switch stays on", async () => {
  const quiet = await automationsStory({ windows: [{ scope: "*", from: "00:00", to: "23:59", tz: "UTC" }] })();
  assert.match(text(line(quiet, "Fix api issues")), /^Fix api issues Quiet until .*23:59.*\. When an issue is labelled fix-api/);
  assert.match(line(quiet, "Fix api issues"), /aria-checked="true"/);
  assert.doesNotMatch(text(line(quiet, "Docs nightly")), /Quiet until/, "one that is off waits for nothing");
  assert.doesNotMatch(text(panel(await automationsStory({ windows: [] })(), "p-wac-list")), /Quiet until/);
});

test("a roadmap that drives is a learning automation, in shadow until its drive switch is on, and not known where it was not read", async () => {
  const at = async (state) => text(line(await triggerListGolden({ state, whole: true }), "web roadmap"));
  assert.match(await at("drive"), /^web roadmap When a Now slot on web's roadmap frees, pi would start the next item\. .* Shadow$/);
  assert.match(await at("drive-on"), /pi starts the next item\. .* On$/);
  assert.match(await at("drive-unread"), /pi would start the next item\. .* Not known$/, "never On, whatever the failed read carried");
  assert.match(line(await triggerListGolden({ state: "drive", whole: true }), "web roadmap"), /href="\/projects\/web\/roadmap"/);
});

test("a watch rule has the switch every rule has, a form of one press held to the entry the page drew", async () => {
  const watch = { index: 4, type: "watch", id: "shop-5xx", source: "sentry:shop", flow: "triage", mode: "flow" };
  const row = line(await triggerListGolden({ whole: true, extraTriggers: [watch] }), "shop-5xx");
  assert.match(text(row), /^shop-5xx When sentry:shop reports something, pi looks into it with triage/);
  assert.match(row, /<form class="act" data-action="trigger-off" data-at-once autocomplete="off"><input type="hidden" name="index" value="4" data-type="int"><input type="hidden" name="pageDigest" value="[0-9a-f]{64}"><button class="wf-sw wf-sw--on" type="submit" role="switch" aria-checked="true" aria-label="shop-5xx">/);
  assert.doesNotMatch(line(await triggerListGolden({ role: "viewer", whole: true, extraTriggers: [watch] }), "shop-5xx"), /<form|role="switch"/);
});

test("one that is always on is paused by its switch, and one that ran its one time has none", async () => {
  const story = await automationsStory()();
  assert.match(line(story, "triage"), /<form class="act" data-action="resident-pause"[^>]*><input type="hidden" name="name" value="triage">/);
  const spent = lines(await triggerListGolden({ state: "spent", whole: true })).find((l) => l.includes('aria-label="It ran once"'));
  assert.ok(spent, "its line stays");
  assert.doesNotMatch(spent, /role="switch"/);
});

test("Triggers stylesheet is byte-identical to its published generator source", () => {
  const source = readFileSync(new URL("../../design/tools/triggers_controls.py", import.meta.url), "utf8");
  const pasted = /^TRIGGERS_CSS = """([^]*?)"""/m.exec(source);
  assert.ok(pasted, "one literal stylesheet in the published source");
  assert.equal(TRIGGERS_CSS, pasted[1]);
});

test("label conjunctions remain complete and PR selectors apply only to labeled deliveries", async () => {
  for (const type of ["label", "pull_request"]) {
    const page = await triggerListGolden({ extraTriggers: [{ index: 8, type, forge: "forgejo", flow: "review", any: ["alternative-a"], all: ["required-b"], none: ["excluded-c"], ...(type === "pull_request" ? { action: ["opened", "labeled", "review_submitted"] } : {}) }] });
    const shown = text(lines(page).find((l) => l.includes("required-b")));
    assert.match(shown, /labelled alternative-a , and with required-b , and not excluded-c/);
    assert.ok(!shown.includes("alternative-a or required-b"));
    assert.match(shown, type === "label" ? /When an issue is labelled alternative-a/ : /When a pull request opens, is labelled or gets a review \(a label delivery only where it is labelled/);
  }
});

test("long names, labels, phrases and folders are sent whole", async () => {
  const page = await triggerListGolden({ state: "long-names", whole: true });
  for (const said of ["Tidy every documentation folder before each nightly release", "pi:frontend-design-system-tokens-and-the-components-that-use-them", "@pi-please-look-at-this-comment-and-do-what-it-asks-of-you-today"]) assert.ok(text(panel(page, "p-wac-list")).includes(said), said);
  assert.equal(days(page, "Tidy every documentation folder before each nightly release").length, 7);
  assert.doesNotMatch(panel(page, "p-wac-week"), /…/, "nothing is cut on the server");
});

test("what never takes effect stands on top only where the files prove it, with the way to change it", async () => {
  const page = await triggerListGolden({ state: "never", whole: true });
  assert.match(text(panel(page, "p-wac-look")), /^Needs a look fix \(Trigger 5\) never starts Rule 5 never starts: rule 2 is earlier and takes every issue labelled go\. Open it$/);
  assert.match(panel(page, "p-wac-look"), /<a class="btn btn--sm" href="\/automation\/triggers\/5">Open it<\/a>/);
  const viewer = panel(await triggerListGolden({ role: "viewer", state: "never", whole: true }), "p-wac-look");
  assert.match(text(viewer), /Rule 5 never starts/);
  assert.doesNotMatch(viewer, /class="btn|<form/);
  assert.equal(panel(await triggerListGolden({ whole: true }), "p-wac-look"), EMPTY("p-wac-look"), "nothing proven, no panel");
  assert.equal([...(await triggerListGolden({ state: "closed-week", whole: true })).matchAll(/together cover the whole week/g)].length, 1, "one note for every rule it holds");
});

test("a triggers file that can't be read, and machines whose files differ, are said first and never as nothing to do", async () => {
  assert.match(text(panel(await triggerListGolden({ state: "unreadable" }), "p-wac-look")), /The triggers file could not be read/);
  assert.match(text(panel(await triggerListGolden({ state: "refused" }), "p-wac-look")), /The triggers file does not load/);
  assert.match(text(panel(await triggerListGolden({ state: "machines-differ", whole: true }), "p-wac-look")), /Machines differ build3 and mini1: .*Open build3/);
  assert.match(text(panel(await triggerListGolden({ state: "slipped", whole: true }), "p-wac-look")), /tidy \(Trigger 1\) did not start on time .*See why/);
});

test("what waits for a person stands on top with the way to answer, and Needs you narrows the list to it (#1462)", async () => {
  const page = await triggerListGolden({ state: "needs", kind: "needs", whole: true });
  assert.deepEqual(names(page), ["fix (Trigger 2)"]);
  assert.match(text(panel(page, "p-wac-list")), /All 4 Needs you 1 /);
  const look = panel(page, "p-wac-look");
  assert.match(text(look), /fix \(Trigger 2\) asks a question web#12, .* Answer$/);
  assert.match(look, /class="mk mk--ask"/);
  // A viewer reads that a person is asked, and has no button to answer.
  const viewer = await triggerListGolden({ state: "needs", whole: true, role: "viewer" });
  assert.match(text(panel(viewer, "p-wac-list")), /Needs a person 1 /);
  assert.doesNotMatch(panel(viewer, "p-wac-look"), /class="btn/);
  // A wait check that answers unreadably names its rule by its row and holds no run: it is counted on that rule.
  assert.match(text(panel(await triggerListGolden({ state: "wait-unclear", whole: true }), "p-wac-list")), /All 4 Needs you 1 /);
  const asks = await triggerListGolden({ state: "resident-asks", whole: true });
  assert.match(text(panel(asks, "p-wac-list")), /All 5 Needs you 1 .*Always on 1/);
  assert.match(text(panel(asks, "p-wac-look")), /triage asks a question .* Answer$/);
});

test("a pool is a bar with who pays for it, one that is gone needs a look, and models not read draw no bar", async () => {
  const page = await automationsStory()();
  assert.match(line(page, "Fix api issues"), /<a class="au-p" href="\/spend\/models\/pool\?name=strong&amp;scope=default"><b>Strong<\/b><svg[^>]*aria-label="Strong, who draws now: [^"]*50%/);
  assert.match(text(line(page, "Docs nightly")), /deepseek-v3\.2 no pool/);
  assert.match(text(panel(page, "p-wac-pools")), /What they draw from .*the other one has one model .*Strong every project .*3 automations/);
  const gone = await automationsStory({ entries: [{ ...POOLS_ENTRIES[0], run: { ...POOLS_ENTRIES[0].run, modelSelection: { strategy: "random", pool: "gonepool" } } }, ...POOLS_ENTRIES.slice(1)] })();
  assert.match(text(panel(gone, "p-wac-look")), /Fix api issues asks for a pool that is gone Gonepool is not in the file, so it starts nothing until it has a pool or a model\. Choose a pool$/);
  const unread = await automationsStory({ change: (m) => Object.assign(m, { state: "unreadable", sharedPools: [], randomPools: [] }) })();
  assert.match(text(panel(unread, "p-wac-pools")), /The models could not be read, so who draws now is not known\./);
  assert.doesNotMatch(panel(unread, "p-wac-list"), /who draws now/);
  assert.equal(panel(await triggerListGolden({ whole: true }), "p-wac-pools"), EMPTY("p-wac-pools"), "no pool has a name: no panel");
});

test("seven lines stand, the rest one press away, and none is left out", async () => {
  const many = Array.from({ length: 24 }, (_, i) => ({ ...POOLS_ENTRIES[i % 4], name: `Rule ${i + 1}` }));
  const page = await automationsStory({ entries: many, chat: false })();
  assert.equal(lines(page).length, 25, "24 rules and one that is always on");
  const [first, more] = panel(page, "p-wac-list").split('<details class="cl-f"');
  assert.equal([...first.matchAll(/class="au-o"/g)].length, 7);
  assert.match(text(`<details${more}`), /18 more/);
});

test("with none yet, saying what you want leads; without an Assistant the form asks the same", async () => {
  const empty = await triggerListGolden({ state: "empty", whole: true });
  assert.ok(empty.indexOf('id="p-wac-new"') < empty.indexOf('id="p-wac-list"'));
  assert.match(text(panel(empty, "p-wac-new")), /This deployment has no Assistant to read a sentence\. The form asks the same things\. Fill in the form Set up the Assistant/);
  const story = panel(await automationsStory()(), "p-wac-new");
  assert.match(story, /<input type="text" id="wac-say" maxlength="2000"/);
  assert.match(story, /data-chat-say="[^"]+" data-chat-say-field="wac-say">Draft it<\/button>/);
});

test("a choice of the project list goes to its page, and never to an address that is not this console's", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { Event, runConsoleScript } = await import("./helpers/script-dom.mjs");
  const went = (value, hook = " data-goes") => {
    const w = runConsoleScript(CONSOLE_SCRIPT, `<!doctype html><html><body data-page="automation"><main><select${hook}><option value="${value}">x</option></select></main></body></html>`, { url: "/automation" });
    const pick = w.document.querySelector("select");
    pick.dispatchEvent(new Event("change", { bubbles: true }));
    return w.location.assigned;
  };
  assert.deepEqual(went("/automation?project=ops"), ["/automation?project=ops"]);
  for (const other of ["//evil.example", "https://evil.example", "javascript:alert(1)", "/\\evil.example", "ops", ""]) assert.deepEqual(went(other), [], other);
  assert.deepEqual(went("/automation?project=ops", ""), [], "a list without the hook goes nowhere");
});

test("one that is always on has the way to message it where it takes messages, for a person who may", async () => {
  const link = 'href="/automation/residents/triage/messages"';
  const messages = { people: true };
  assert.ok(panel(await automationsStory({ messages })(), "p-wac-list").includes(link));
  assert.ok(!panel(await automationsStory({ messages, role: "viewer" })(), "p-wac-list").includes(link));
  assert.ok(!panel(await automationsStory()(), "p-wac-list").includes(link), "one whose worker delivers none has no box to write in");
});

test("what a rule may cost never reads as more than the deployment allows, and a pool none of whose models can run says so", async () => {
  const entries = [{ ...POOLS_ENTRIES[0], run: { ...POOLS_ENTRIES[0].run, maxCostUsd: "50.00" } }, ...POOLS_ENTRIES.slice(1)];
  assert.match(text(panel(await automationsStory({ entries })(), "p-wac-list")), /\$50\.00 a run, or the deployment's limit where that is lower/);
  const stop = (m) => { for (const pool of [...m.sharedPools, ...m.randomPools]) for (const c of pool.candidates) Object.assign(c, { state: "cooling-down", stoppedBy: "Cooling down", stoppedCode: "cooling-down", shareNow: 0, stoppedUntil: null }); };
  assert.match(text(panel(await automationsStory({ change: stop })(), "p-wac-list")), /none can run now/);
  assert.doesNotMatch(text(panel(await automationsStory()(), "p-wac-list")), /none can run/);
});

test("a viewer's list says what is an operator's and what is held back", async () => {
  assert.match(text(panel(await automationsStory({ role: "viewer" })(), "p-wac-list")), /Changing an automation is an operator's\..* are held back\./);
  assert.doesNotMatch(text(panel(await automationsStory()(), "p-wac-list")), /held back/);
});
