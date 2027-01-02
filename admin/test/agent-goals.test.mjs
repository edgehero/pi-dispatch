import assert from "node:assert/strict";
import { test } from "node:test";
import { changesOver } from "@edgehero/pi-dispatch/goal-changes";
import { GOALS_PROPOSALS_DAY, makeAgentGoals, proposedOf } from "../src/agent-goals.mjs";
import { isGoalsAskedId, makeGoalsAsked, newGoalsAskedId, storedGoalsAsked } from "../src/goals-asked.mjs";
import { ACTION_AGENT_POLICIES, actionAgentPolicy, authorizeTransition } from "../src/action-policy.mjs";
import { GOALS_DRAFT_ACTIONS } from "../src/console/goals-draft-actions.mjs";
import { grantBrief } from "../src/console/grant-actions.mjs";
import { NOW, PROJECTS, day, goal, id, readOf } from "../../worker/test/helpers/goal-read-fixture.mjs";

// Issue #1912: what of a session's words can be a goal, whether it may propose one, and that no goal's name goes back to it. The served console is goals-propose.integration.test.mjs.
const NAMES = ["Zebra launch", "Walrus exports", "Otter over", "Lynx reached"];
const read = () => readOf({ goals: [goal(1, { name: NAMES[0] }), goal(2, { name: NAMES[1], helps: [id(1)] }), goal(3, { name: NAMES[2], ended: { at: 5, by: "ops", role: "person" } }), goal(4, { name: NAMES[3], reached: { at: 5, by: "ops", role: "person" } })], projects: [...PROJECTS, { id: "web", members: ["github:acme/web"] }] });
const ids = () => { let n = 50; return () => id((n += 1)); };
const said = (list, r = read(), more = {}) => proposedOf(list, r, { newId: ids(), ...more });

test("goals are proposed with every word a goal may have, and one can help another of the same proposal", () => {
  const got = said([{ name: " Pay by invoice ", why: "So they buy.", day: day(40), label: "invoices", projects: ["web"], helps: [id(1)] }, { name: "VAT is right", helps: "#1" }]);
  assert.deepEqual(got.proposed, [
    { k: "new", goal: id(51), name: "Pay by invoice", for: "So they buy.", day: day(40), label: "invoices", projects: ["web"], why: null }, { k: "new", goal: id(52), name: "VAT is right", why: null },
    { k: "help", goal: id(51), on: id(1), why: null }, { k: "help", goal: id(52), on: id(51), why: null },
  ]);
  const made = changesOver(read(), got.proposed, { at: NOW, by: "sam", role: "person" });
  assert.deepEqual(made.left, []);
  const at = made.change?.goals ?? made.goals;
  const one = [...(at instanceof Map ? at.values() : Object.values(at ?? {}))].find((g) => g?.id === id(51));
  assert.ok(one, JSON.stringify(Object.keys(made)));
  assert.deepEqual([one.name, one.why, one.day, one.label, one.projects, one.helps], ["Pay by invoice", "So they buy.", day(40), "invoices", ["web"], [id(1)]]);
});

test("what can't be a goal is refused whole, by its number and the rule, and never with a goal's name or the word it was given", () => {
  const ok = { name: "Canary words" };
  const wide = readOf({ goals: [goal(1, { name: NAMES[0] }), ...Array.from({ length: 8 }, (_, i) => goal(i + 2, { name: `${NAMES[1]} ${i}`, helps: [id(1)] }))], tasks: {} });
  for (const [list, why, r] of [
    [null, /list of 1 to 8 goals/], [[], /list of 1 to 8/], [Array.from({ length: 9 }, (_, i) => ({ name: `n${i}` })), /list of 1 to 8/], [["x"], /not written as a goal/], [[null], /not written as a goal/],
    [[{ ...ok, ended: true }], /a field a proposal does not take/], [[{ ...ok, parts: ["api/exports"] }], /does not take/], [[{}], /The goal: name /], [[ok, { name: "" }], /Goal 2: name /], [[{ name: 3 }], /name /],
    [[{ ...ok, why: "a\nb" }], /why must be on one line/], [[{ ...ok, why: "x".repeat(601) }], /why /], [[{ ...ok, day: "2027-02-30" }], /day /], [[{ ...ok, day: day(-1) }], /day has gone by/], [[{ ...ok, label: "x".repeat(101) }], /at most 100/],
    [[{ ...ok, projects: ["gone"] }], /a project that is not there/], [[{ ...ok, projects: ["web", "web"] }], /each once/], [[{ ...ok, helps: 3 }], /helps must be a list/], [[{ ...ok, helps: ["#1"] }], /no other goal of this proposal/], [[{ ...ok, helps: ["#2"] }], /no other goal/],
    [[{ ...ok, helps: [id(3)] }], /not there, or that was ended/], [[{ ...ok, helps: ["Zebra"] }], /not there/], [[{ name: NAMES[0].toLowerCase() }], /name of a goal that is there already/], [[ok, ok], /Goal 2 has the name/],
    [[{ ...ok, helps: ["#2"] }, { name: "b", helps: ["#1"] }], /circle/], [[{ ...ok, helps: [id(1)] }], /more than 8 subgoals/, wide], [[{ ...ok, helps: Array.from({ length: 21 }, (_, i) => id(i + 100)) }], /helps takes at most 20 goals/],
    [[{ name: `Cafe${"\u0301".repeat(9)}` }], /name has too many marks on one letter/], [[{ ...ok, why: `e${"\u0301".repeat(40)}` }], /why has too many marks/],
  ]) {
    const got = said(list, r);
    assert.match(got.refusal ?? "nothing was refused", why, JSON.stringify(list)?.slice(0, 120));
    assert.ok(got.refusal.endsWith("Nothing was proposed."));
    for (const word of [...NAMES, "Zebra", "Walrus", "Canary"]) assert.ok(!got.refusal.includes(word), `${word}: ${got.refusal}`);
  }
  assert.match(said([{ name: "Token sk-abc" }], read(), { hides: (t) => t.includes("sk-") }).refusal, /looks like a key or a token/);
  assert.equal(said([{ ...ok, day: day(0) }]).refusal, undefined, "today is a day");
});

const session = Object.freeze({ name: "my-terminal", role: "agent", tokenHash: "b".repeat(64) });
const GRANT = Object.freeze({ projects: ["web"], actions: ["propose"], answersADay: null, usdADay: null, ownerDecisions: false, until: "2027-01-20T00:00:00.000Z", by: "rob", at: "2026-12-30T00:00:00.000Z" });
const BODY = Object.freeze({ goals: [{ name: "Pay", projects: ["web"] }], onWordOf: "yes, make it" });

test("a session may propose only within a grant that says so, in its projects, on a person's words, and another action is none of it", async () => {
  const over = (own, known = ["web", "api"]) => makeAgentGoals({ redis: null, grantOf: () => own, projects: () => known });
  const mine = over({ grant: GRANT });
  const ok = await mine.judge(session, "goals-propose", BODY);
  assert.deepEqual([ok.evidence, ok.said], [{ action: "goals-propose", act: "propose", by: "rob", at: GRANT.at, until: GRANT.until }, { onWordOf: "yes, make it" }]);
  for (const [service, body, why, status] of [
    [over({ grant: { ...GRANT, actions: ["withdraw", "answer", "report", "tick"] } }), BODY, /does not let it propose goals/, 403], [mine, { ...BODY, goals: [{ name: "x", projects: ["api"] }] }, /does not name one of these projects/, 403],
    [mine, { ...BODY, goals: [{ name: "x", projects: "api" }] }, /does not name one/, 403], [mine, { ...BODY, keep: ["0"] }, /and nothing else/, 403], [mine, { goals: BODY.goals }, /quote what/, 400], [mine, { ...BODY, onWordOf: " " }, /quote what/, 400],
    [over({ grant: GRANT }, null), BODY, /could not be read/, 503], [over({ grant: GRANT }, ["api"]), BODY, /does not name one/, 403], [over({ refusal: "ended", status: 403 }), BODY, /^ended$/, 403],
  ]) { const got = await service.judge(session, "goals-propose", body); assert.match(got.refusal ?? "", why); assert.equal(got.status, status); }
  assert.deepEqual(await mine.judge(session, "goal-make", BODY), { none: true });
  assert.deepEqual(await mine.judge({ name: "rob", role: "operator" }, "goals-propose", BODY), { none: true });
  assert.deepEqual(await over({ none: true }).judge(session, "goals-propose", BODY), { none: true });
});

test("the widest grant still opens no other action on a goal, and a person's own call is a person's", () => {
  const evidence = { action: "goals-propose", act: "propose", by: "rob", at: GRANT.at, until: GRANT.until };
  assert.equal(authorizeTransition({ actor: { name: "my-terminal", role: "agent" }, action: "goals-propose", surface: "api", requestGrant: evidence }).ok, true);
  for (const action of Object.keys(ACTION_AGENT_POLICIES).filter((n) => /^goals?-/.test(n) && n !== "goals-propose")) for (const planted of [evidence, { ...evidence, action }]) assert.equal(authorizeTransition({ actor: { name: "my-terminal", role: "agent" }, action, surface: "api", requestGrant: planted }).ok, false, action);
  assert.deepEqual([actionAgentPolicy("goals-propose").mode, [...actionAgentPolicy("goals-propose").tools]], ["person", []]);
  assert.match(grantBrief({ ...GRANT, actions: ["withdraw", "propose"] }), /^read and withdraw requests and propose goals$|propose goals/);
});

test("the day is counted in one step, and one that could not be counted is refused", async () => {
  const broken = { get: async () => { throw new Error("no"); }, eval: async () => { throw new Error("no"); } };
  const over = (redis, own = { grant: GRANT }) => makeAgentGoals({ redis, grantOf: () => own, projects: () => ["web"], now: () => NOW });
  const evidence = { at: GRANT.at };
  assert.equal((await over(broken).weigh(session)).status, 503);
  assert.equal((await over(broken).take(session, evidence)).status, 503);
  for (const had of ["x", "-1"]) assert.equal((await over({ get: async () => had }).weigh(session)).status, 503, had);
  assert.deepEqual((await over({ get: async () => "9" }).weigh(session)).lines, [`Proposal 10 of ${GOALS_PROPOSALS_DAY} today`]);
  assert.equal((await over({ get: async () => "10" }).weigh(session)).status, 429);
  assert.equal((await over({ eval: async () => 0 }).take(session, evidence)).status, 429);
  const asked = [];
  for (const own of [{ none: true }, { refusal: "ended", status: 403 }, { grant: { ...GRANT, at: "2026-12-31T00:00:00.000Z" } }]) assert.equal((await over({ eval: async () => asked.push(1) }, own).take(session, evidence)).status, 403);
  assert.deepEqual(asked, [], "nothing is counted of a grant that was stopped or changed");
});

test("a stored proposal is rebuilt from its fields, and one that is not whole is none", () => {
  const { proposed, about } = said([{ name: "Pay", helps: [id(1)] }]);
  const whole = { v: 1, id: newGoalsAskedId(), at: new Date(NOW).toISOString(), session: "my-terminal", for: "rob", said: "yes", proposed, about };
  assert.ok(isGoalsAskedId(whole.id) && !isGoalsAskedId(whole.id.slice(1)) && !isGoalsAskedId(`${whole.id}0`));
  const kept = storedGoalsAsked(JSON.stringify({ ...whole, more: "x" }));
  assert.deepEqual([kept.session, kept.for, kept.said, kept.proposed, "more" in kept], ["my-terminal", "rob", "yes", proposed, false]);
  for (const bad of [{ v: 2 }, { id: "0123456789abcdef" }, { at: "x" }, { session: "a b" }, { for: undefined }, { said: "" }, { said: "x".repeat(5000) }, { proposed: [] }, { proposed: [{ k: "nope" }] }, { about: undefined }]) assert.equal(storedGoalsAsked(JSON.stringify({ ...whole, ...bad })), null, JSON.stringify(bad).slice(0, 60));
  for (const text of ["", "{", "null", "[]", "3"]) assert.equal(storedGoalsAsked(text), null, text);
});

test("a write Valkey never answered is said to be unsure, and one that was never sent is not", async () => {
  const propose = GOALS_DRAFT_ACTIONS.find((a) => a.name === "goals-propose");
  const { proposed, about } = said([{ name: "Pay" }]);
  const over = (redis) => makeGoalsAsked({ redis, now: () => NOW, goals: {} });
  const apply = (redis) => propose.apply({ target: newGoalsAskedId(), payload: { proposed, about, said: "yes" } }, { session, requestFor: "rob", now: () => NOW, a: { goals: { over: async (fn) => fn(read()) }, goalsAsked: over(redis) } });
  const lost = { hgetall: async () => ({}), eval: async () => { throw new Error("gone"); } };
  const unsure = await apply(lost);
  assert.deepEqual([unsure.partial, /may or may not wait on Goals/.test(unsure.invalid)], [true, true], JSON.stringify(unsure));
  const never = await apply({ ...lost, hgetall: async () => { throw new Error("gone"); } });
  assert.deepEqual([never.partial, /nothing was proposed/.test(never.invalid)], [undefined, true], JSON.stringify(never));
});
