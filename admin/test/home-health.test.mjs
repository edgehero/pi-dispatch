/** Home's line of the health targets that are off (issue #1316, the WorkHome card's `p-wh-flow`). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { healthFacts } from "../src/project-facts.mjs";
import { HOME_HEALTH_UNKNOWN_MS, homeHealthLine } from "../src/console/panels/home-health.mjs";
import { HOME_WORDS } from "../src/console/panels/home.mjs";
import { HOME_HEALTH, drawHomeHealth } from "./helpers/home-health-goldens.mjs";
import { OVERVIEW_CALM, overviewSnapshot } from "./helpers/panel-goldens.mjs";

const NOW = Date.UTC(2026, 11, 25, 12, 0);
const HOUR = 3_600_000;
const target = (over = {}) => ({ id: "issues", measure: "open-items", repo: "github:acme/api", max: 10, state: "off", value: 14, offSince: NOW - 2 * HOUR, at: NOW, ...over });
const facts = (projects) => healthFacts({ state: "read", projects: Object.fromEntries(Object.entries(projects).map(([id, targets]) => [id, { targets }])) });
const words = (health) => { const got = homeHealthLine(health, NOW); return got === null ? null : String(got).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([,;.:])/g, "$1").trim(); };

test("a target that is off is named with its project and for how long, the longest first", () => {
  assert.equal(words(facts({ api: [target()] })), "1 health target is off: api, open issues, for 2h 0m.");
  const two = facts({ api: [target()], web: [target({ id: "ci", measure: "ci-red-hours", offSince: NOW - 50 * HOUR }), target({ id: "slow", measure: "probe", probe: "error-rate", offSince: null })] });
  assert.equal(words(two), "3 health targets are off: web, red CI, for 2d 2h; api, open issues, for 2h 0m; web, probe error-rate, since when is not known.");
  assert.match(String(homeHealthLine(two, NOW)), /href="\/projects\/web#p-wp-health"/);
  const many = facts({ api: Array.from({ length: 5 }, (_, i) => target({ id: `t${i}` })) });
  assert.match(words(many), /^5 health targets are off: .*; and 2 more\.$/);
});

test("a target met, or not known for a moment, has no line; one not known for a day does; nothing is called healthy", () => {
  const unknown = (ms) => target({ state: "unknown", unknown: { reason: "forge-timeout", since: NOW - ms } });
  assert.equal(words(facts({ api: [target({ state: "met", offSince: null })] })), null);
  assert.equal(words(facts({})), null);
  assert.equal(words(facts({ api: [unknown(HOUR)] })), null);
  assert.equal(words(facts({ api: [unknown(HOME_HEALTH_UNKNOWN_MS)] })), "1 health target is not known: api, open issues, for 1d 0h.");
  assert.equal(words(facts({ api: [target({ state: "unknown", unknown: null })] })), null);
  assert.match(words(facts({ api: [target(), unknown(3 * HOME_HEALTH_UNKNOWN_MS)] })), /is off: .* 1 health target is not known:/);
});

test("a read that failed is said, and a console that reads none has no line", async () => {
  assert.match(words(healthFacts({ unread: "store-unreadable" })), /not read this time, so one that is off may be missing/);
  assert.equal(words(undefined), null);
  const failed = await drawHomeHealth({ health: async () => { throw new Error("ECONNREFUSED"); } });
  assert.match(failed, /Health targets: not read this time/);
  assert.match(failed, /Where the work is/, "the rest of the page stands");
  assert.ok(!(await drawHomeHealth({ health: undefined })).includes("Health targets:"));
});

test("an operator, a viewer and an agent's token read the same line: ids, closed words and times", async () => {
  for (const role of ["operator", "viewer", "agent"]) assert.match((await drawHomeHealth({ role })).replace(/<[^>]+>/g, ""), /1 health target is off: api, open issues, for 2h 0m\./, role);
  const kept = agentReadProjection({ healthByProject: healthFacts(HOME_HEALTH) });
  assert.equal(kept.healthByProject.projects.api.targets[0].state, "off");
});

test("nothing is green or 'No problems.' above a line that says a target is off, not known or not read", async () => {
  const calm = overviewSnapshot(OVERVIEW_CALM);
  const lines = async (health) => [...(await drawHomeHealth({ snapshot: calm, health })).matchAll(/<p class="fl__h tone-([a-z]+)">.*?<\/p>/gs)].map((m) => [m[1], m[0].replace(/<[^>]+>/g, " ")]);
  const fine = await lines(async () => ({ ...HOME_HEALTH, sources: [] }));
  assert.deepEqual([fine.length, fine[0][0], fine[0][1].includes(HOME_WORDS.noProblems)], [1, "ok", true], "with nothing to say of a target the line is what it was");
  for (const [health, said] of [[async () => HOME_HEALTH, /is off/], [async () => { throw new Error("down"); }, /not read this time/]]) {
    const got = await lines(health);
    assert.equal(got.length, 2);
    assert.match(got[1][1], said);
    assert.ok(got.every(([tone]) => tone !== "ok"), JSON.stringify(got));
    assert.ok(!got.some(([, words]) => words.includes(HOME_WORDS.noProblems)));
    assert.ok(got[0][1].includes(HOME_WORDS.noOtherProblems));
  }
});
