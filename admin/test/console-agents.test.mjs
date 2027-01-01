import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENTS, GUARANTEES, GUARANTEE_NAMES } from "@edgehero/pi-dispatch/agents";
import { agentReadProjection } from "../src/agent-read.mjs";
import { AGENTS_HREF, AGENTS_WORDS, TRY_HREF, agentLacksText, agentNeedsHtml, agentSays, venuesAgents } from "../src/console/panels/agents.mjs";
import { updatesAgent, updatesRest } from "../src/console/panels/updates.mjs";
import { resolveSearch } from "../src/console/search.mjs";
import { modelRunRecord } from "../src/read-model.mjs";
import { agentTrial } from "./helpers/agent-trial.mjs";
import { jobsOn } from "./helpers/pools-goldens.mjs";
import { tasksSnapshot } from "./helpers/task-goldens.mjs";

// Issue #1320: the agent table on Fleet, what an automation needs of its agent, and what one could not do on a run.

const text = (markup) => String(markup).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const upper = (words) => `${words[0].toUpperCase()}${words.slice(1)}`;

test("Fleet's table has a row for each guarantee, in words a person knows and never by its key, with pi's word beside it", () => {
  const card = String(venuesAgents({}));
  const rows = [...card.matchAll(/<tr><td><b>(.*?)<\/b><\/td><td>(.*?)<\/td><\/tr>/g)].map(([, name, said]) => [text(name), text(said)]);
  assert.deepEqual(rows, GUARANTEE_NAMES.map((name) => [upper(GUARANTEES[name].can), AGENTS.pi.declares[name] === "enforced" ? "yes" : "yes, by itself"]));
  for (const name of GUARANTEE_NAMES) if (/[A-Z]/.test(name)) assert.ok(!card.includes(name), name);
  assert.ok(text(card).includes(AGENTS_WORDS.same) && text(card).includes(AGENTS_WORDS.self));
  assert.ok(!text(venuesAgents({}, { made: { declares: { steer: "absent" } } })).includes(AGENTS_WORDS.self), "what no row says is not explained");
});

test("a second agent gets a column of its own: by itself, no, and not tried are three answers, each in words", () => {
  const made = { ...AGENTS, made: { declares: { steer: "absent", skills: "asserted", awaitInput: "enforced" } } };
  const said = text(venuesAgents({}, made));
  for (const words of ["Take a message while it works yes no", "Use your skills yes, by itself yes, by itself", "Go on after a crash yes not tried", AGENTS_WORDS.self]) assert.ok(said.includes(words), words);
  assert.deepEqual(["enforced", "asserted", "absent", undefined, null, "constructor"].map((word) => text(agentSays(word))), ["yes", "yes, by itself", "no", "not tried", "not tried", "not tried"]);
});

const trial = agentTrial;

test("an agent that was tried stands beside pi with what its trial saw, one that was not has a way to try it, and an unread answer says so (issue #1320)", () => {
  const card = (agentTrials) => String(venuesAgents({ data: { now: 60_000, agentTrials } }));
  const tried = card([trial()]);
  assert.match(tried, /<th[^>]*>Antigravity/);
  for (const [name, said] of [["mcpTools", "yes, by itself"], ["steer", "no"], ["costCapPerCall", "no"], ["mcpServers", "no"], ["recoverTranscript", "no Its trial saw it. No job does it yet."]]) {
    const row = [...tried.matchAll(/<tr>.*?<\/tr>/g)].map((m) => text(m[0])).find((r) => r.startsWith(upper(GUARANTEES[name].can)));
    assert.ok(row.slice(upper(GUARANTEES[name].can).length).replace(/^ (yes, by itself|yes)/, "").trim().startsWith(said), `${name}: ${row}`);
  }
  assert.ok(text(tried).includes(AGENTS_WORDS.noJob) && text(tried).includes("on mini1"));
  const untried = card([]);
  assert.ok(!/<th[^>]*>Antigravity/.test(untried) && untried.includes(TRY_HREF) && text(untried).includes("Antigravity was not tried yet"));
  assert.match(text(card([trial({ version: "1.6.4" })])), /was not tried at 1\.6\.7 yet/);
  assert.match(text(card(null)), /could not be read just now/);
  assert.ok(!text(card(null)).includes("was not tried"));
});

test("Updates offers the trial to an operator alone, says what it saw, and how each machine stands with it for jobs", () => {
  const host = { name: "mini1", live: true, version: "5.9.0", requests: true };
  const view = (role, agentTrials) => ({ role, csrf: "x", data: { now: 60_000, updates: { state: "looking", hosts: [], packages: [], recent: [], backups: {}, agentTrials }, snapshot: { hosts: { rows: [host] } } } });
  const never = text(updatesAgent(view("viewer", [])));
  assert.ok(never.includes("It was not tried yet") && never.includes("costs nothing"));
  assert.ok(!String(updatesAgent(view("viewer", []))).includes("host-agent-try"));
  const tried = text(updatesAgent(view("viewer", [trial()])));
  assert.match(tried, /A job with it gets 11 of the 19 things it may ask for/);
  assert.ok(tried.includes(AGENTS_WORDS.before) && tried.includes(AGENTS_WORDS.noJob));
  assert.match(text(updatesAgent(view("viewer", null))), /could not be read just now/);
  const lineOf = (trials) => text(updatesRest(view("viewer", trials)));
  assert.match(lineOf([]), /Try another agent Antigravity: not tried/);
  assert.match(lineOf([trial()]), /Try another agent Antigravity: tried(?!,)/, "no machine says anything");
  for (const [state, line, words] of [["ready", "runs jobs on mini1", /Where it can run a job mini1 runs jobs with it/], ["signed-out", "tried, no machine can run a job with it now", /Nobody signed in to it on mini1 Sign in on Subscriptions\. Until then a job with it is refused there/], ["trial-needed", "tried", /mini1 tries it out before the first job It costs nothing/]]) {
    const at = view("viewer", [trial()]); at.data.snapshot.hostBudgets = jobsOn(state);
    assert.ok(text(updatesRest(at)).includes(`Try another agent Antigravity: ${line}`), state);
    assert.match(text(updatesAgent(at)), words);
    assert.match(text(venuesAgents({ data: { now: 60_000, agentTrials: [trial()], snapshot: { hostBudgets: jobsOn(state) } } })), words);
  }
  assert.match(lineOf(null), /Try another agent not known/);
});

test("an automation lists what its own fields and its deployment ask, and no more", () => {
  const items = (run, added) => [...String(agentNeedsHtml(run, added)).matchAll(/<li>(.*?)<\/li>/g)].map((m) => text(m[1]));
  assert.deepEqual(items({ maxTurns: "none" }), ["Keep to the rules you set for every job: yes"]);
  assert.deepEqual(items({ maxTurns: "none", steer: true, flow: "fix" }, { capped: true }), ["Stop at your limit in dollars: yes", "Count what its helpers spend: yes", "Take a message while it works: yes", "Keep to the rules you set for every job: yes", "Use your skills: yes, by itself"]);
  assert.ok(String(agentNeedsHtml({})).includes(`href="${AGENTS_HREF}"`));
  assert.match(text(agentNeedsHtml({}, {}, { subscriptionAuth: "where a plan pays", piExtensions: "where its machine has some" })), /Only known when a job starts, and not in this list: Run on a subscription, where a plan pays Run your pi extensions and their commands, where its machine has some /);
  assert.ok(!text(agentNeedsHtml({}, { subscription: true }, { subscriptionAuth: "where a plan pays" })).includes("Only known when"), "what is known is not said twice");
});

test("a run says what its agent could not do in the table's order, and a record's unknown words reach no page and no model", () => {
  assert.equal(agentLacksText({ agentLacks: ["steer", "<b>x</b>", "costCapPerCall"] }), "stop at your limit in dollars and take a message while it works");
  for (const none of [{}, null, { agentLacks: [] }, { agentLacks: "steer" }, { agentLacks: ["later"] }]) assert.equal(agentLacksText(none), null);
  assert.deepEqual(modelRunRecord({ jobId: "a", agentLacks: ["steer", "/etc/passwd"] }).agentLacks, ["steer"]);
  assert.deepEqual(agentReadProjection({ agentLacks: ["steer", "/etc/passwd"] }).agentLacks, ["steer"], "an agent's own read too");
  assert.equal(Object.hasOwn(modelRunRecord({ jobId: "a", agentLacks: ["/etc/passwd"] }), "agentLacks"), false);
});

test("searching for agents opens the table itself, after a machine of that name", async () => {
  const tasks = await tasksSnapshot();
  const fleet = (hostBudgets = []) => ({ snapshot: async () => ({ ...tasks, hostBudgets }), runById: async () => ({ missing: true }) });
  for (const words of ["agents", "Agent"]) assert.deepEqual(await resolveSearch(fleet(), words, "viewer"), { page: "venues", query: {}, part: "p-wvc-agents" });
  assert.deepEqual(await resolveSearch(fleet([{ name: "agents" }]), "agents", "viewer"), { page: "host", query: { name: "agents" } });
});
