/** Which logins and credits an automation's jobs can reach (issues #1605 and #1606): the switch's row and its previews say what the worker does. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { creditOf, creditVerdict } from "@edgehero/pi-dispatch/plan-credit";
import { nextLogins } from "../../worker/src/login-next.mjs";
import { creditMarkLines, creditsUsed, deploymentModelsOf, loginReach, takesItsPlaceLines } from "../src/login-reach.mjs";
import { automationCreditLine, automationLoginPart } from "../src/console/panels/automation-login.mjs";
import { creditFixture, loginsFixture } from "./helpers/logins-fixture.mjs";

const NOW = Date.UTC(2026, 6, 18, 15, 50);
const text = (value) => String(value).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#39;", "'").replace(/ ([.,;:])/g, "$1");
const NO_PROJECTS = { missing: true };
/** Claude alone: the row an automation's Edit tab draws, and both previews, over the same published status and files. */
function said({ change = () => {}, t = {}, projects = NO_PROJECTS, defaults, editor = {} } = {}) {
  const { status, text: names } = loginsFixture(NOW, change), row = { type: "label", forge: "github", provider: "anthropic", model: "claude-opus-4-1", maxCostUsd: "2.00", ...t };
  const view = { role: "operator", now: NOW, data: { now: NOW, loginText: names, ...(defaults ? { triggerEditor: { defaults, ...editor } } : {}), snapshot: { subscriptionAuth: status, projects } } };
  const part = automationLoginPart(view, row, { index: 0, pageDigest: "a".repeat(64), slot: "x" });
  const { type, forge, folder, repository, runKind, ...run } = row;
  const reach = loginReach({ status, on: { type }, run: { ...run, kind: runKind ?? forge, folder, repository }, projects: projects.projects ?? (projects.missing ? [] : null), deployment: defaults && Object.keys(editor ?? {}).length === 0 ? { ...defaults, allowedModels: defaults.models } : null });
  const drawn = `${part?.login.body ?? ""}${part?.credit?.body ?? ""}`, body = text(drawn), at = body.indexOf("Go on with the plan's credit when the plan is full");
  return { reach, row: at < 0 ? "" : body.slice(at), html: drawn, line: automationCreditLine(view, row), on: creditMarkLines(reach, true).join("\n"), off: creditMarkLines(reach, false).join("\n") };
}
const usedBy = (team, mine) => (s, { row }) => { row("claude-team").credit.usedBy = team; row("claude-own").credit.usedBy = mine; };
const listOn = (s) => { s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; };
const both = (...changes) => (s, more) => changes.forEach((one) => one(s, more));

test("the credit's switch, a credit for every automation: on from the start, and off is a word of its own", () => {
  const change = usedBy("every", "every"), all = said({ change });
  assert.match(all.html, /name="on" value="false"[^]*aria-checked="true"/, "nothing is in the file, and it is on");
  assert.match(all.row, /A run then takes at most \$2\.00 of it, its own limit Claude, work: \$61\.90 left of \$100\.00 On from the start, for each automation with a limit in dollars\. Off here keeps the credit for the others\./);
  assert.doesNotMatch(all.row, /Claude, own/, "not a login it runs on");
  assert.equal(all.line, "first, when the plan is full");
  assert.equal(all.off, "Its jobs go on no more with the credit of claude-team\nOff here keeps the credit for the others\nWhen its login's plan is full, its jobs wait for the plan");
  const off = said({ change, t: { planCredit: false } });
  assert.match(off.html, /name="on" value="true"[^]*aria-checked="false"/);
  assert.equal(off.line, "off here, so its jobs keep the credit for the others");
  assert.equal(off.on, "It may then go on with the credit of claude-team\nIt spends no other login's credit");
});

test("the credit's switch, every credit for marked automations: off from the start, and a mark spends it", () => {
  const change = usedBy("marked", "marked"), marked = said({ change });
  assert.match(marked.html, /aria-checked="false"/);
  assert.match(marked.row, /Off from the start: this credit is for automations that are marked/);
  assert.equal(marked.line, "for marked automations only, and this is none");
  assert.equal(marked.on, "It may then go on with the credit of claude-team\nIt spends no other login's credit");
  assert.equal(marked.off, "Its jobs use no included credit now, and none after this\nWhen its login's plan is full, its jobs wait for the plan", "it spends none before it either");
  const on = said({ change, t: { planCredit: true } });
  assert.match(on.html, /aria-checked="true"/);
  assert.equal(on.line, "first, when the plan is full");
});

test("the credit's switch, a mix: the row names the credit that is spent and the one that needs a mark, and one press uses both", () => {
  // The default is open to every automation; a project its jobs may be of is on the other login.
  const change = usedBy("every", "marked"), projects = { projects: [{ id: "docs", members: ["github:acme/docs"], logins: { anthropic: "claude-own" } }] };
  const mix = said({ change, projects });
  assert.match(mix.html, /name="on" value="false"[^]*aria-checked="true"[^]*name="on" value="true"[^]*Preview using every one of them/);
  assert.match(mix.row, /Claude, own: \$139\.00 left of \$200\.00\. Only for automations that are marked for it, and this is none/);
  assert.match(mix.row, /Change who may use it/);
  assert.equal(mix.line, "first, when the plan is full: that of Claude, work");
  assert.match(mix.on, /^It may then go on with the credits of claude-team and claude-own\n/);
  assert.match(mix.off, /^Its jobs go on no more with the credit of claude-team\n/, "only what it spends now");
  const on = said({ change, projects, t: { planCredit: true } });
  assert.doesNotMatch(on.row, /marked for it|every one of them/);
  assert.match(on.off, /^Its jobs go on no more with the credit/);
});

test("the credit's switch, a chosen login: only its credit counts, and a project's choice only where the automation has none", () => {
  const change = usedBy("every", "marked"), projects = { projects: [{ id: "web", members: ["local:/srv/web"], logins: { anthropic: "claude-own" } }] };
  const own = said({ change, t: { logins: { anthropic: "claude-own" } } });
  assert.match(own.row, /Claude, own: \$139\.00/);
  assert.doesNotMatch(own.row, /Claude, work/);
  assert.match(own.on, /^It may then go on with the credit of claude-own\n/);
  const team = said({ change, t: { logins: { anthropic: "claude-team" } }, projects });
  assert.deepEqual(team.reach.credits.map((one) => one.id), ["claude-team"]);
  // A repository of its own: the project it is in, and no other one's choice nor the default beside it.
  const at = (repository) => said({ change, projects: { projects: [{ id: "docs", members: ["github:acme/docs"], logins: { anthropic: "claude-own" } }] }, t: { type: "cron", forge: "github", repository } }).reach.credits.map((one) => one.id);
  assert.deepEqual([at("acme/docs"), at("acme/web")], [["claude-own"], ["claude-team"]]);
  assert.deepEqual(said({ change, t: { provider: "openai", model: "gpt-5" } }).reach.credits.map((one) => one.id), ["chatgpt-main"], "only of the plan its model is on");
});

test("the credit's switch, a list of next logins: its logins count too, in the order the worker takes them", () => {
  const next = said({ change: both(usedBy("marked", "every"), listOn) }), ORDER = /A list of next logins is on for Claude on mini1: claude-team and claude-own, in this order, and each login's credit goes before the plan of the next/;
  assert.match(next.row, /Claude, work: [^.]*\.\d\d left of \$100\.00\. Only for automations that are marked/);
  assert.match(next.row, /on for Claude on mini1: Claude, work and Claude, own, in this order\. Each login's credit goes before the plan of the next\./);
  assert.match(next.on, ORDER);
  assert.match(next.off, /no more with the credit of claude-own\n[^]*its jobs go on with the plan of the next login in its list that has room, or wait$/);
  for (const words of [next.on, next.off, next.row]) assert.doesNotMatch(words, /no other login's credit|every plan/);
  // On one machine's own queue a job is met by no other, so another machine's login is none of its next ones.
  assert.deepEqual(said({ change: both(usedBy("marked", "every"), listOn), t: { worker: "mini1" } }).reach.credits.map((one) => one.id), ["claude-team"]);
  // A list without its login says nothing for it.
  assert.deepEqual(said({ change: both(listOn, (s) => { s.hosts.mini1.next = { anthropic: ["claude-own", "claude-x"] }; }) }).reach.lists, []);
});

test("the order said is the worker's own, and what is used is what its verdict lets through", async () => {
  const { reach } = said({ change: both(usedBy("marked", "every"), listOn) });
  const { moved } = await nextLogins({ logins: { anthropic: "claude-team" }, lists: { anthropic: { logins: ["claude-own", "claude-team"] } }, providers: ["anthropic"], stands: async (_provider, id) => ({ state: "full", until: null, ...(id === "claude-team" ? {} : { credit: true }) }) });
  assert.deepEqual([reach.credits.map((one) => one.id), moved.anthropic], [["claude-team", "claude-own"], { from: "claude-team", to: "claude-own", credit: true }]);
  for (const usedByWord of ["marked", "every"]) for (const marked of [true, null, false]) {
    const credit = creditOf({ usd: 20, renews: "monthly", nextBilling: "2027-01-10", key: "PI_PLAN_CREDIT_KEY_A", usedBy: usedByWord, confirmsNoPaidCredits: true });
    const spent = creditVerdict({ job: { maxCostUsd: 2, maxCostMicros: 2_000_000 }, provider: "anthropic", routes: [{ provider: "anthropic" }], credit, marked, key: "ok", view: { amount: 20_000_000, left: 20_000_000, before: 0, sure: null, closed: null, end: 1 } }).ok;
    assert.equal(creditsUsed(said({ change: usedBy(usedByWord, "marked") }).reach, marked, { limited: true }).length === 1, spent, `${usedByWord}, ${marked}`);
  }
});

test("a credit nobody could read is not known, on the tab and in both previews, and never none", () => {
  const away = (s, { row }) => { s.partial = true; Object.assign(row("claude-own"), { state: "other-host", quota: undefined, credit: undefined }); delete s.hosts.mini2; };
  const on = { logins: { anthropic: "claude-own" }, planCredit: true };
  const gone = said({ change: away, t: on });
  assert.match(gone.row, /Claude, own: not known, mini2 is away/);
  assert.match(gone.on, /^Whether claude-own has a credit is not known: mini2 is away$/);
  assert.match(gone.off, /^Whether claude-own has a credit is not known: mini2 is away$/);
  assert.match(gone.line, /not known now/);
  // A worker from before credits, or one whose own read failed, publishes no field; one that has none says null.
  const older = said({ change: (s, { row }) => { row("claude-own").credit = undefined; }, t: on }), none = said({ change: (s, { row }) => { row("claude-own").credit = null; }, t: on });
  assert.match(older.row, /Claude, own: not known, mini2 does not say/);
  assert.match(none.row, /No login it can run on has an included credit, so there is none to use/);
  assert.match(none.on, /so nothing changes until one is set up on Connections/);
  for (const got of [gone, older]) assert.doesNotMatch(got.row + got.on + got.off, /No login it can run on|nothing changes|wait for the plan/);
  assert.equal(said({ change: (s, { row }) => { row("claude-team").credit = undefined; } }).row, "", "an older worker's one login asks nothing");
  const files = said({ projects: { unreadable: "EACCES" } });
  assert.match(files.row, /Its project may have chosen another login: the projects could not be read/);
  assert.match(files.off, /Its project may have chosen another login/);
  for (const words of [files.on, files.off]) assert.doesNotMatch(words, /no other login's credit/, "which login it is, is not known");
  assert.match(files.on, /credit of claude-team/);
  assert.match(said({ change: (s) => { s.partial = true; }, t: { ...on, logins: { anthropic: "claude-gone" } } }).row, /claude-gone: not known, since not every machine could be read/);
  assert.deepEqual([creditMarkLines(null, true).length, creditMarkLines(null, false)], [1, ["Which credits its jobs use now could not be read just now. They use none after this"]]);
  assert.match(creditMarkLines(files.reach, false, { limited: false }).join(), /no dollar limit of its own, so it spends no credit/);
});

test("choosing a login says what takes its place: nothing, the list with each login's credit, or that it is not known", () => {
  const MINE = { on: { type: "label" }, run: { provider: "anthropic", model: "claude-opus-4-1" } };
  const lines = (change, login = "claude-team", provider = "anthropic", more = MINE) => takesItsPlaceLines(loginsFixture(NOW, change).status, { provider, login, ...more }).join("\n");
  assert.equal(lines(), "No other login takes its place\nWork that may use an included credit goes on with claude-team's once the plan is full");
  assert.equal(lines(listOn), "A list of next logins is on for it on mini1: when its plan is full, new jobs go on with claude-own\nWork that may use an included credit goes on with that of claude-team and claude-own too: each login's credit goes before the plan of the next");
  assert.equal(lines(both(listOn, (s, { row }) => { row("claude-own").credit = null; })).split("\n")[1], "Work that may use an included credit goes on with that of claude-team too: each login's credit goes before the plan of the next");
  assert.equal(lines(() => {}, "ultra-main", "google-ai-ultra", { ...MINE, run: { provider: "google-ai-ultra", model: "gemini-3-pro" } }), "No other login takes its place");
  assert.equal(lines(() => {}, "ultra-main", "google-ai-ultra"), "It uses no model of Google AI Ultra now, so its jobs use this login only once it does");
  // The automation's own: a list its jobs do not use, or use in part, is not promised, and says why.
  const two = { run: { ...MINE.run, fallbackModels: ["openai/gpt-5"] }, on: MINE.on };
  assert.equal(lines(listOn, "claude-team", "anthropic", two), "No other login takes its place. Its jobs use models of more than one provider, so they go on with no login of another machine\nWork that may use an included credit goes on with claude-team's once the plan is full");
  const resumes = { on: { type: "pull_request" }, run: { ...MINE.run, resume: true } }, KEEPS = "No other login takes its place, and no list does: a job on a pull request goes on with its conversation, so it stays on its login";
  assert.equal(lines(listOn, "claude-team", "anthropic", resumes), `${KEEPS}\nWork that may use an included credit goes on with claude-team's once the plan is full`);
  assert.equal(takesItsPlaceLines(null, { provider: "anthropic", login: "x", ...resumes }).join(), KEEPS, "whatever the machines say");
  // Issue #1778: a group opens no login that the machine's own list has not, and the machine's list none that the group has not.
  const within = (may, change = listOn) => takesItsPlaceLines(loginsFixture(NOW, change).status, { provider: "anthropic", login: "claude-team", may, ...MINE }).join("\n");
  // A third login that mini1 has and its list has not, and then one that is on the list and not in the group.
  const spare = (s, tools) => { listOn(s, tools); s.connections.push({ ...structuredClone(tools.row("claude-own")), id: "claude-spare", ownerHost: "mini1" }); s.hosts.mini1.logins["claude-spare"] = { provider: "anthropic", ownerHost: "mini1" }; };
  const onList = (s, tools) => { spare(s, tools); s.hosts.mini1.next = { anthropic: ["claude-spare", "claude-own", "claude-team"] }; };
  assert.match(within(["claude-team", "claude-own", "claude-spare"], spare), /new jobs go on with claude-own$/m);
  assert.match(within(["claude-team", "claude-own", "claude-spare"], onList), /new jobs go on with claude-own and claude-spare, in this order$/m);
  assert.match(within(["claude-team", "claude-own"], onList), /new jobs go on with claude-own$/m);
  assert.match(within(["claude-team", "claude-own", "claude-spare"]), /new jobs go on with claude-own$/m);
  assert.match(within(["claude-team", "claude-own", "claude-spare"]), /^claude-spare can't take its place on mini1: the list of next logins there does not have it\. A group opens no login by itself$/m);
  assert.doesNotMatch(within(["claude-team", "claude-own"], () => {}), /go on with claude-own/, "no list is on for it");
  assert.match(within(["claude-team"]), /^Only claude-team pays for it/);
  assert.match(lines(listOn, "claude-team", "anthropic", { on: { type: "label" }, run: resumes.run }), /new jobs go on with claude-own/, "an issue's job is moved");
  const allowed = { on: MINE.on, run: { ...MINE.run, models: ["anthropic/claude-opus-4-1", "openai/gpt-5"] } };
  assert.equal(lines(() => {}, "claude-team", "anthropic", allowed), "No other login takes its place\nIt uses models of Claude and ChatGPT, and a credit pays for one provider alone. So its jobs spend none, and wait for the plan");
  const gpt = { on: MINE.on, run: { provider: "openai", model: "gpt-5", models: ["openai/gpt-5"] } };
  assert.equal(lines(listOn, "claude-team", "anthropic", gpt), "It uses no model of Claude now, so its jobs use this login only once it does");
  assert.equal(lines(listOn, "claude-team", "anthropic", { ...gpt, run: { ...gpt.run, models: ["openai/gpt-5", "anthropic/claude-opus-4-1"] } }), "No other login takes its place", "a list goes with the model a job starts on");
  assert.match(lines(listOn, "claude-team", "anthropic", {}), /new jobs go on with claude-own\n[^]*\nA job that resumes a pull request's conversation stays on its login all the same, and one with models of more than one provider/, "a project's automations are not known here");
  for (const unknown of [lines(() => {}, "claude-gone"), takesItsPlaceLines(null, { provider: "anthropic", login: "x" }).join(), lines((s, { row }) => { row("claude-own").state = "other-host"; delete s.hosts.mini2; }, "claude-own")]) assert.match(unknown, /^No other login takes its place, unless a list of next logins is on for it\. Then each login's credit goes before the plan of the next$/);
});

test("one id on two machines: each is a login of its own, with its own credit, and is named with its machine", () => {
  const twins = (s, { row, now }) => { s.connections.push({ ...row("claude-team"), ownerHost: "mini2", active: false, credit: creditFixture(now, { usedBy: "every" }) }); s.hosts.mini2.logins["claude-team"] = { provider: "anthropic", ownerHost: "mini2" }; };
  const got = said({ change: twins, t: { logins: { anthropic: "claude-team" } } });
  assert.match(got.row, /on mini1: [^]*Only for automations that are marked[^]*on mini2: /);
  assert.match(got.off, /no more with the credit of claude-team on mini2\n/);
  assert.equal(got.html.match(/<option value="claude-team"/g).length, 1);
  assert.match(got.html, />Claude, work, claude-team, on mini1 and mini2<\/option>/);
});

test("an automation that may call two providers: no credit pays for its jobs, on the tab and in both previews", () => {
  const two = { models: ["anthropic/claude-opus-4-1", "openai/gpt-5"] }, WHY = "It uses models of Claude and ChatGPT, and a credit pays for one provider alone. So its jobs spend none, and wait for the plan";
  for (const t of [two, { ...two, auxiliaryModels: ["openai/gpt-5"] }]) for (const word of ["every", "marked"]) {
    const got = said({ change: usedBy(word, word), t });
    assert.ok(got.row.includes(`${WHY}.`), got.row);
    assert.doesNotMatch(got.row, /left of|marked/);
    assert.deepEqual([got.on, got.off], [WHY, WHY]);
    assert.match(got.line, /can't use the included credit with models of more than one provider/);
    assert.doesNotMatch(got.html, /data-action="plan-credit-use"/, "nothing to switch on");
    assert.match(said({ change: usedBy(word, word), t: { ...t, planCredit: true } }).html, /data-action="plan-credit-use"[^]*aria-checked="true"/, "a mark that is there can be taken off");
  }
  // The list may still move it to another plan, and then that is what it waits for.
  assert.match(said({ change: both(usedBy("every", "every"), listOn), t: two }).off, /spend none, and wait for a plan in its list with room$/);
  // A pool's models each stand for themselves; an auxiliary model comes with every one of them.
  const pool = { provider: undefined, model: undefined, modelSelection: { strategy: "random", candidates: two.models }, ...two };
  assert.deepEqual(said({ t: pool }).reach.credits.map((one) => one.id), ["claude-team", "chatgpt-main"]);
  const part = said({ change: usedBy("every", "every"), t: { ...pool, auxiliaryModels: ["openai/gpt-5"] } });
  assert.deepEqual([part.reach.credits.map((one) => one.id), part.reach.apart.map((one) => one.id)], [["chatgpt-main"], ["claude-team"]]);
  for (const words of [part.row, part.on, part.off]) assert.match(words, /A job of it on Claude may call another provider's models too, and a credit pays for one provider alone\. So that job spends none, and waits for the plan/);
  assert.equal(said({ change: (s, { row }) => { row("claude-team").credit = null; row("chatgpt-main").credit = null; }, t: two }).row, "", "and with no credit anywhere nothing is said of one");
});

test("the models an automation does not name are the deployment's: its default, and its list of allowed ones", () => {
  const { status } = loginsFixture(NOW), of = (run, deployment) => loginReach({ status, on: { type: "label" }, run, projects: [], deployment });
  const env = { PI_PROVIDER: "openai", PI_MODEL: "gpt-5", PI_ALLOWED_MODELS: "openai/gpt-5" }, ids = (reach) => reach.credits.map((one) => one.id);
  assert.deepEqual([ids(of({}, deploymentModelsOf(env))), ids(of({}, null)), ids(of({}, deploymentModelsOf(env, { provider: "anthropic", model: "claude-opus-4-1" })))], [["chatgpt-main"], ["claude-team", "chatgpt-main"], []]);
  const both = deploymentModelsOf({ ...env, PI_ALLOWED_MODELS: "openai/gpt-5,anthropic/claude-opus-4-1" });
  assert.deepEqual([ids(of({}, both)), ids(of({ models: ["openai/gpt-5"] }, both))], [[], ["chatgpt-main"]], "a list of its own stands before the deployment's");
  assert.equal(deploymentModelsOf({ PI_ALLOWED_MODELS: "no list" }), null);
  const view = said({ t: { models: undefined }, defaults: { provider: "anthropic", model: "claude-opus-4-1", models: ["anthropic/claude-opus-4-1", "openai/gpt-5"] } });
  assert.match(view.row, /It uses models of Claude and ChatGPT/, "on the tab too, from what its editor read");
  for (const editor of [{ settingsProblem: "does not load" }, { forgeProblem: "could not be read" }]) assert.doesNotMatch(said({ t: { models: undefined }, defaults: { provider: "anthropic", model: "claude-opus-4-1", models: ["anthropic/claude-opus-4-1", "openai/gpt-5"] }, editor }).row, /It uses models of/, "nothing is said from a file that was not read");
});

test("models nobody could read are said as not known, on the tab and in the switch's preview, and only of an automation that takes the deployment's", () => {
  const unread = { settingsProblem: "does not load" }, NOT_KNOWN = /Which models it uses is not known: it takes this deployment's, and the ?\.env or the settings they stand in could not be read/;
  const said1 = (t, editor) => { const { row, on, off } = said({ t, defaults: { provider: "openai", model: "gpt-5", models: null }, ...(editor ? { editor } : {}) }); return [row, on, off].map((words) => NOT_KNOWN.test(words)); };
  assert.deepEqual(said1({ provider: undefined, model: undefined }, unread), [true, true, true]);
  assert.deepEqual(said1({ provider: undefined, model: undefined }, null), [false, false, false], "read, so nothing is in doubt");
  assert.deepEqual(said1({}, unread), [false, false, false], "its own model stands in its own entry");
});

test("a job of one machine's own queue: that machine's default pays, and no login another machine keeps", () => {
  const change = (s, { row }) => { usedBy("every", "every")(s, { row }); s.hosts.mini2.bound = { anthropic: { id: "claude-own", ownerHost: "mini2" } }; };
  const at = (worker, more = {}) => said({ change, t: { type: "cron", forge: "github", repository: "acme/web", ...(worker ? { worker } : {}), ...more } });
  assert.deepEqual([at("mini1"), at("mini2"), at(null)].map((one) => one.reach.credits.map((c) => c.id)), [["claude-team"], ["claude-own"], ["claude-team", "claude-own"]]);
  assert.match(at("mini2").off, /no more with the credit of claude-own\n/);
  assert.deepEqual(at("mini1", { logins: { anthropic: "claude-own" } }).reach.credits, [], "chosen, and kept by a machine that never meets the job");
});

test("paid extra usage is said last, on the tab, its line and both previews, and the credits of that login and its list stay", () => {
  const extra = (s, { row }) => { row("claude-team").extraUsageCreditMicros = 5_000_000; row("claude-team").quota.extraUsage = { enabled: true }; s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; s.hosts.mini1.next = { anthropic: ["claude-team", "claude-own"] }; };
  const past = /paid extra usage goes last, only for a job that neither its plan, nor a credit, nor a next login can carry\. It is on your bill, up to \$5\.00 a job/;
  const got = said({ change: both(usedBy("every", "every"), extra), t: { models: ["anthropic/claude-opus-4-1"] } });
  const tab = text(got.html), at = tab.indexOf("paid extra usage goes last");
  assert.ok(at > tab.indexOf("Go on with the plan's credit when the plan is full"), "it stands after the credit's switch");
  for (const words of [tab, got.on, got.off]) assert.match(words, past);
  assert.equal(got.line, "first, when the plan is full, and paid extra usage of Claude, work last of all, up to $5.00 a job");
  assert.deepEqual([got.reach.credits.map((one) => one.id), got.reach.lists.length, got.reach.extra.map((one) => one.id)], [["claude-team", "claude-own"], 1, ["claude-team"]]);
  // With no credit anywhere there is nothing to switch, and the extra usage is still said.
  const none = said({ change: (s, c) => { extra(s, c); s.hosts.mini1.next = {}; c.row("claude-team").credit = null; }, t: { models: ["anthropic/claude-opus-4-1"] } });
  assert.doesNotMatch(none.html, /data-action="plan-credit-use"/); assert.match(text(none.html), /paid extra usage goes last/);
  // Allowed here and off at the provider: no job goes past the plan.
  const off = said({ change: (s, c) => { extra(s, c); c.row("claude-team").quota.extraUsage = { enabled: false }; }, t: { models: ["anthropic/claude-opus-4-1"] } });
  assert.ok(off.reach.extra.length === 0 && off.reach.credits.length === 2 && !past.test(off.on));
});
