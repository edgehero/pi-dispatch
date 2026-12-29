import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENTS, GUARANTEES, GUARANTEE_NAMES } from "@edgehero/pi-dispatch/agents";
import { agentReadProjection } from "../src/agent-read.mjs";
import { AGENTS_HREF, AGENTS_WORDS, agentLacksText, agentNeedsHtml, agentSays, venuesAgents } from "../src/console/panels/agents.mjs";
import { resolveSearch } from "../src/console/search.mjs";
import { modelRunRecord } from "../src/read-model.mjs";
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

test("an automation lists what its own fields and its deployment ask, and no more", () => {
  const items = (run, added) => [...String(agentNeedsHtml(run, added)).matchAll(/<li>(.*?)<\/li>/g)].map((m) => text(m[1]));
  assert.deepEqual(items({ maxTurns: "none" }), ["Keep to the rules you set for every job: yes"]);
  assert.deepEqual(items({ maxTurns: "none", steer: true, flow: "fix" }, { capped: true }), ["Stop at your limit in dollars, or keep to the models you allow: yes", "Count what its helpers spend: yes", "Take a message while it works: yes", "Keep to the rules you set for every job: yes", "Use your skills: yes, by itself"]);
  assert.ok(String(agentNeedsHtml({})).includes(`href="${AGENTS_HREF}"`));
  assert.match(text(agentNeedsHtml({}, {}, { subscriptionAuth: "where a plan pays", piExtensions: "where its machine has some" })), /Only known when a job starts, and not in this list: run on a subscription \(where a plan pays\); run your pi extensions and their commands \(where its machine has some\)\./);
  assert.ok(!text(agentNeedsHtml({}, { subscription: true }, { subscriptionAuth: "where a plan pays" })).includes("Only known when"), "what is known is not said twice");
});

test("a run says what its agent could not do in the table's order, and a record's unknown words reach no page and no model", () => {
  assert.equal(agentLacksText({ agentLacks: ["steer", "<b>x</b>", "costCapPerCall"] }), "stop at your limit in dollars, or keep to the models you allow and take a message while it works");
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
