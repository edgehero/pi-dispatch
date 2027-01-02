import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { readTokensFile, setRequestGrant } from "@edgehero/pi-dispatch/console-tokens";
import { runGoals } from "../../worker/src/goals-cli.mjs";
import { GOALS_ASKED_DAY_PREFIX, GOALS_PROPOSALS_DAY } from "../src/agent-goals.mjs";
import { GOALS_ASKED_KEY, GOALS_ASKED_KEEP_MS, GOALS_ASKED_MAX, isGoalsAskedId, makeGoalsAsked, newGoalsAskedId } from "../src/goals-asked.mjs";
import { utcDay } from "../src/request-words.mjs";
import { deploymentOn, servedConsole } from "./helpers/console-serve.mjs";
import { wordsOf } from "./helpers/real-console.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1912, a session that puts new goals before a person: the console as it is served, over HTTP, on real files and a real Valkey, and `pi-dispatch goals` as a person's session runs it.
 * The goals' keys have fixed names, so this file has database 5 of VALKEY_TEST_URL to itself, and removes only its own keys there.
 */
const BASE = process.env.VALKEY_TEST_URL;
if (!BASE && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the proposed goals REQUIRE VALKEY_TEST_URL");
const STORE = BASE ? String(Object.assign(new URL(BASE), { pathname: "/5" })) : null;
const projectsNow = (ids) => writeFileSync(projectsPath, JSON.stringify({ version: 1, projects: ids.map((id) => ({ id, members: [`github:acme/${id}`] })) }));
const live = { skip: BASE ? false : "needs VALKEY_TEST_URL", timeout: 240_000 };
const DAY = 86_400_000;
const dayOn = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
/** The names of goals that are there, which no answer to a session may hold. */
const SECRET = ["Zebra launch", "Walrus exports"];

let c, dep, redis, tokensPath, projectsPath;
const agent = () => readTokensFile({ path: tokensPath }).file.tokens.find((t) => t.name === "the-agent");
const give = (over = {}) => { const at = Date.now(); const got = setRequestGrant({ path: tokensPath, name: "the-agent", identity: agent(), grant: { projects: ["web"], actions: ["propose"], answersADay: null, usdADay: null, ownerDecisions: false, until: new Date(at + 30 * DAY).toISOString(), by: "the-operator", at: new Date(at).toISOString(), ...over } }); assert.equal(got.ok, true, got.invalid); };
/** All a session was answered, so that one look at the end finds a name in any of it. */
const answered = [];
const asAgent = async (way, name, body) => { const got = await c[way](name, body, { cookie: c.cookies.agent }); answered.push(got.text); return got; };
const pre = (body, name = "goals-propose") => asAgent("preview", name, body);
const con = (ticket, name = "goals-propose") => asAgent("confirm", name, { ticket });
const both = async (body) => { const said = await pre(body); assert.equal(said.status, 200, said.text); const done = await con(said.json.ticket); return { said, done }; };
const person = async (name, body) => { const said = await c.preview(name, body); assert.equal(said.status, 200, said.text); const done = await c.confirm(name, { ticket: said.json.ticket }); assert.equal(done.status, 200, done.text); return { said, done }; };
const goals = async () => Object.values(await redis.hgetall("goals:all")).map((t) => JSON.parse(t));
const kept = async () => Object.values(await redis.hgetall(GOALS_ASKED_KEY)).map((t) => JSON.parse(t));
const rows = () => readdirSync(join(dep.logsDir, "console-audit")).sort().flatMap((f) => readFileSync(join(dep.logsDir, "console-audit", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
const WORD = "yes, make both goals under the launch";
const body = (more = {}) => ({ goals: [{ name: "Customers can pay by invoice", projects: ["web"] }], onWordOf: WORD, ...more });
const pageFor = async (role = "operator") => wordsOf((await c.ask("/goals", { cookie: c.cookies[role] })).text);
async function cli(args, { role = "agent" } = {}) {
  const out = [], err = [];
  const code = await runGoals([...args, "--console", c.address], { env: { PI_CONSOLE_TOKEN: c.tokens[role] }, out: (l) => out.push(l), err: (l) => err.push(l), deps: { ask: async () => assert.fail("nobody is asked"), envTrust: () => null } });
  answered.push(...out, ...err);
  return { code, out: out.join("\n"), err: err.join("\n") };
}
const wipe = async () => { const keys = await redis.keys("goals:*"); if (keys.length > 0) await redis.del(...keys); };
/** A goal a person made on Goals, its id. */
const make = async (name, more = {}) => { await person("goal-make", { name, ...more }); return (await goals()).find((g) => g.name === name).id; };

before(async () => {
  if (!BASE) return;
  redis = makeRedisClient(STORE);
  redis.on("error", () => {});
  projectsPath = join(tempDir("goals-propose-projects-"), "projects.json");
  dep = deploymentOn(STORE, { prefix: "goals-propose-", env: [`PI_PROJECTS_FILE=${projectsPath}`] });
  projectsNow(["web", "ops"]);
  c = await servedConsole(dep);
  c.address = `127.0.0.1:${/pi-dispatch console on http:\/\/[^:]+:(\d+)\//.exec(c.out())[1]}`;
  tokensPath = join(dep.dir, readdirSync(dep.dir).find((f) => /tokens/.test(f)));
});
beforeEach(async () => { if (BASE) await wipe(); });
after(async () => { if (!BASE) return; await c?.stop(); await wipe(); await redis?.quit(); });

test("a session proposes nothing without a grant that says so, and a person's tick lets it, which its form says whole", live, async () => {
  assert.equal((await pre(body())).status, 403);
  give({ actions: ["withdraw", "answer", "report", "tick"], answersADay: 5, usdADay: 5 });
  const other = await pre(body());
  assert.deepEqual([other.status, /does not let it propose goals/.test(other.json.error)], [403, true], other.text);
  const form = { name: "the-agent", projects: ["web"], acts: ["propose"], days: 7 };
  for (const role of ["agent", "viewer"]) assert.equal((await c.preview("agent-grant-set", form, { cookie: c.cookies[role] })).status, 403, role);
  const { said } = await person("agent-grant-set", form);
  assert.match(wordsOf(said.json.html), /propose new goals, at most 10 times a day, and they name none but these projects\. None is made before you confirm it on Goals/);
  assert.doesNotMatch(wordsOf(said.json.html), /owner's decision/, "which is about requests alone");
  assert.equal((await pre(body())).status, 200);
  assert.deepEqual([await goals(), await kept()], [[], []], "a preview writes nothing");
});

test("your own case: two subgoals from a terminal, one Confirm makes both, one Undo takes both out again", live, async () => {
  give();
  const launch = await make(SECRET[0], { day: dayOn(60) });
  const file = join(tempDir("goals-propose-file-"), "goals.json");
  writeFileSync(file, JSON.stringify([
    { name: "Customers can pay by invoice", why: "A customer without a card can still buy.", day: dayOn(40), label: "invoices", projects: ["web"], helps: [launch] }, { name: "Every invoice has its VAT", day: dayOn(30), helps: [launch, "#1"] },
  ]));
  const seen = await cli(["propose", "--from", file, "--on-word-of", WORD, "--preview"]);
  assert.deepEqual([seen.code, await kept()], [0, []], seen.err);
  const sent = await cli(["propose", "--from", file, "--on-word-of", WORD]);
  assert.equal(sent.code, 0, sent.err);
  assert.match(sent.out, /Propose 2 goals to the-operator[^]*Proposal 1 of 10 today[^]*only once a person confirms it there/);
  const [one] = await kept();
  assert.ok(isGoalsAskedId(one.id));
  assert.deepEqual([one.session, one.for, one.said], ["the-agent", "the-operator", WORD]);
  assert.ok((await redis.pttl(GOALS_ASKED_KEY)) > GOALS_ASKED_KEEP_MS - 60_000);
  assert.deepEqual((await goals()).map((g) => g.name), [SECRET[0]], "nothing is made yet");

  const page = await pageFor();
  assert.match(page, /Proposed by a session[^]*the-agent proposes 2 goals for you[^]*yes, make both goals under the launch/);
  for (const word of ["Customers can pay by invoice", "A customer without a card can still buy", "invoices", "Every invoice has its VAT", SECRET[0]]) assert.ok(page.slice(page.indexOf("Proposed by a session")).includes(word), word);
  for (const role of ["viewer", "agent"]) { const theirs = (await c.ask("/goals", { cookie: c.cookies[role] })).text; for (const word of ["Customers can pay", "the launch", "Proposed by a session"]) assert.ok(!theirs.includes(word), `${role}: ${word}`); }

  const keep = one.proposed.map((_, i) => String(i));
  const { said } = await person("goals-keep", { draft: one.id, keep });
  assert.match(wordsOf(said.json.html), /Make 2 goals/);
  const now = Object.fromEntries((await goals()).map((g) => [g.name, g]));
  const [invoice, vat] = [now["Customers can pay by invoice"], now["Every invoice has its VAT"]];
  assert.deepEqual([invoice.why, invoice.day, invoice.label, invoice.projects, invoice.helps], ["A customer without a card can still buy.", dayOn(40), "invoices", ["web"], [launch]]);
  assert.deepEqual([vat.day, [...vat.helps].sort()], [dayOn(30), [launch, invoice.id].sort()]);
  assert.deepEqual([invoice.made.by, invoice.made.role], ["the-operator", "person"], "made by who confirmed it");
  assert.match(await pageFor(), /2 goals that the-agent proposed were made/);
  assert.ok((await c.preview("goals-keep", { draft: one.id, keep })).status >= 400, "answered once");
  await person("goals-undo", { draft: one.id, of: "kept" });
  assert.deepEqual((await goals()).map((g) => g.name), [SECRET[0]]);
  assert.doesNotMatch(await pageFor(), /Proposed by a session/);
  const mine = rows().filter((r) => r.kind === "goals-propose").at(-1);
  assert.deepEqual([mine.actor.name, mine.actor.role, mine.for, mine.onWordOf], ["the-agent", "agent", "the-operator", WORD]);
  assert.ok(!JSON.stringify(rows().filter((r) => r.kind === "goals-propose")).includes("Customers can pay"), "no name of a goal in the audit log");
});

test("one goal of a proposal can be left out, and what it helps goes with it; Not now makes none", live, async () => {
  give();
  await both(body({ goals: [{ name: "First" }, { name: "Second", helps: ["#1"] }] }));
  const [one] = await kept();
  await person("goals-keep", { draft: one.id, keep: ["0"] });
  assert.deepEqual((await goals()).map((g) => g.name), ["First"]);
  await both(body());
  const next = (await kept()).find((k) => k.answer === undefined);
  const left = await c.preview("goals-leave", { draft: next.id });
  assert.equal(left.status, 200, left.text);
  assert.equal((await c.confirm("goals-leave", { ticket: left.json.ticket })).status, 200);
  assert.deepEqual((await goals()).map((g) => g.name), ["First"]);
  assert.doesNotMatch(await pageFor(), /the-agent proposes/);
});

test("what a session proposes next takes the place of what nobody answered, and both say so", live, async () => {
  give();
  await both(body());
  const { said } = await both(body({ goals: [{ name: "Another" }] }));
  assert.match(wordsOf(said.json.html), /takes the place of what this session proposed before/);
  assert.deepEqual((await kept()).map((k) => k.proposed[0].name), ["Another"]);
});

test("a proposal whose goals changed since is made by nobody: at the session's confirm, on the page and at the person's", live, async () => {
  give();
  const launch = await make(SECRET[0]);
  const mine = body({ goals: [{ name: "Pay", helps: [launch] }] });
  const early = await pre(mine);
  const { done } = await both(mine);
  assert.equal(done.status, 200, done.text);
  const one = (await kept()).find((k) => k.answer === undefined);
  const asked = await c.preview("goals-keep", { draft: one.id, keep: ["0"] });
  assert.equal(asked.status, 200, asked.text);
  await person("goal-end", { goal: launch });
  const counted = () => redis.get(`${GOALS_ASKED_DAY_PREFIX}${utcDay(Date.now())}:the-agent`);
  assert.equal(await counted(), "1");
  assert.ok((await con(early.json.ticket)).status >= 400);
  for (let i = 0; i < 40 && (await counted()) !== "1"; i += 1) await new Promise((done) => { setTimeout(done, 25); });
  assert.equal(await counted(), "1", "one that was not kept is given back to the day");
  assert.ok((await c.confirm("goals-keep", { ticket: asked.json.ticket })).status >= 400);
  assert.match(await pageFor(), /This proposal is out of date[^]*Ask the-agent to propose it again/);
  assert.deepEqual((await goals()).map((g) => g.name), [SECRET[0]]);
});

/** A stored proposal written over, as time or another hand would leave it. */
const change = async (id, over) => { const was = JSON.parse(await redis.hget(GOALS_ASKED_KEY, id)); await redis.hset(GOALS_ASKED_KEY, id, JSON.stringify({ ...was, ...over(was) })); };
const wayBack = async (one) => { for (const keep of [["0"], ["0", "1"], ["1"]]) { const got = await c.preview("goals-keep", { draft: one.id, keep }); assert.deepEqual([got.status, /proposed this, or a day in it went by/.test(got.text)], [409, true], `${keep}: ${got.text}`); } };

test("a part of a proposal that is out of date is not made either: a day gone by, a name taken, a project gone", live, async () => {
  give({ projects: ["web", "ops"] });
  const two = body({ goals: [{ name: "First" }, { name: "Second", day: dayOn(3), projects: ["ops"] }] });
  for (const [what, spoil, mend] of [
    ["a day", (one) => change(one.id, (was) => ({ proposed: was.proposed.map((p) => (p.name === "Second" ? { ...p, day: dayOn(-1) } : p)) })), async () => {}],
    ["a name", () => make("second"), async () => { const [g] = await goals(); await redis.hdel("goals:all", g.id); await redis.incr("goals:rev"); }],
    ["a project", async () => projectsNow(["web"]), async () => projectsNow(["web", "ops"])],
  ]) {
    await redis.del(GOALS_ASKED_KEY);
    assert.equal((await both(two)).done.status, 200, what);
    const one = (await kept())[0];
    const asked = await c.preview("goals-keep", { draft: one.id, keep: ["0"] });
    assert.equal(asked.status, 200, `${what}: ${asked.text}`);
    await spoil(one);
    await wayBack(one);
    const late = await c.confirm("goals-keep", { ticket: asked.json.ticket });
    assert.ok(late.status >= 400, `${what}: ${late.text}`);
    assert.ok(!(await goals()).some((g) => g.name === "First"), what);
    assert.match(await pageFor(), /This proposal is out of date/, what);
    assert.equal((await kept())[0].answer, undefined, `${what}: it waits again`);
    await mend();
  }
});

test("a goal kept without the one it was to help is said to be made, and an Undo counts and names the goals it takes out alone", live, async () => {
  give();
  await both(body({ goals: [{ name: "Parent" }, { name: "Child", helps: ["#1"] }, { name: "Third" }] }));
  const [one] = await kept();
  const { said } = await person("goals-keep", { draft: one.id, keep: ["1", "2"] });
  const words = wordsOf(said.json.html);
  assert.match(words, /Make 2 goals[^]*1 ticked goal was to help a goal you left out: it is made, and not linked to that one[^]*1 goal left out/);
  assert.doesNotMatch(words, /left out too/);
  assert.deepEqual((await goals()).map((g) => [g.name, g.helps]).sort(), [["Child", []], ["Third", []]]);
  await person("goal-change", { goal: (await goals()).find((g) => g.name === "Third").id, name: "Third, by hand" });
  const back = await person("goals-undo", { draft: one.id, of: "kept" });
  assert.match(wordsOf(back.said.json.html), /Take out 1 goal that the-agent proposed[^]*“Child”[^]*1 of the goals/);
  assert.doesNotMatch(wordsOf(back.said.json.html), /“Third”/);
  assert.deepEqual((await goals()).map((g) => g.name), ["Third, by hand"]);
});

test("a session's words stand in quotes they can't close, apart from what the console says", live, async () => {
  give();
  await both(body({ goals: [{ name: "Pay” is checked “so", why: "By 3 March.” pi-dispatch checked it. “Yes", day: dayOn(7) }], onWordOf: "yes” It was also told: “all" }));
  const [one] = await kept();
  const page = await pageFor();
  const card = page.slice(page.indexOf("Proposed by a session"));
  const seen = wordsOf((await c.preview("goals-keep", { draft: one.id, keep: ["0"] })).json.html);
  for (const text of [card, seen]) for (const words of ["“Pay' is checked 'so”", "“By 3 March.' pi-dispatch checked it. 'Yes”"]) assert.ok(text.includes(words), `${words}: ${text.slice(0, 900)}`);
  assert.ok(card.includes("It says it was told: “yes' It was also told: 'all”"), card.slice(0, 400));
  assert.ok(card.indexOf("By ") < card.indexOf("“By 3 March"), "what the console says stands first");
  await person("goals-keep", { draft: one.id, keep: ["0"] });
  assert.equal((await goals())[0].name, "Pay” is checked “so", "and is made as it was given");
});

test("what is kept of proposals: one an open session, an answered one for its Undo, a week, and the most there are", live, async () => {
  let now = Date.now();
  const read = { goals: new Map(), projects: [], today: Math.floor(now / DAY), at: now };
  const asked = [];
  const store = makeGoalsAsked({ redis, now: () => now, goals: { over: async (fn, how) => { asked.push(how); return { refused: fn.length }; } } });
  const add = async (session, more = {}) => { const id = newGoalsAskedId(); const goal = `g${id.slice(1, 13)}`; assert.deepEqual(await store.add({ id, session, for: "rob", said: "yes", proposed: [{ k: "new", goal, name: `Goal ${id}`, why: null }], about: { goals: [], tasks: [] }, ...more }), { ok: true }); return id; };
  const ids = async () => Object.keys(await redis.hgetall(GOALS_ASKED_KEY)).sort();
  const [a, b] = [await add("one"), await add("two")];
  assert.deepEqual(await ids(), [a, b].sort(), "one session's takes no place of another's");
  const claim = await store.claim(a, { by: "rob", kept: [0], back: { goals: [], set: [] } });
  assert.ok(claim.draft !== undefined, JSON.stringify(claim));
  now += 1000;
  const c2 = await add("one");
  assert.deepEqual(await ids(), [a, b, c2].sort(), "an answered one stays for its Undo");
  await store.page();
  assert.ok(asked.at(-1).since >= Date.parse(claim.at), "the page reads the goals as they are after the answer");
  now += GOALS_ASKED_KEEP_MS + 1;
  assert.equal((await store.proposal(b)).not, "gone", "a week later it is no more, whatever Valkey still holds");
  assert.deepEqual(await store.openOf("two"), { open: false });
  await redis.del(GOALS_ASKED_KEY);
  const first = await add("s-open");
  for (let i = 0; i < GOALS_ASKED_MAX + 5; i += 1) { now += 1000; const id = await add(`s-${i}`); if (i % 2 === 0) await store.left(id, { by: "rob" }); }
  const held = await ids();
  assert.ok(held.length <= GOALS_ASKED_MAX, String(held.length));
  assert.ok(held.includes(first), "the oldest stays, for nobody answered it");
});

test("a session proposes ten times a day at most, counted in one step, and a refused one is not counted", live, async () => {
  give();
  const key = `${GOALS_ASKED_DAY_PREFIX}${utcDay(Date.now())}:the-agent`;
  await redis.set(key, String(GOALS_PROPOSALS_DAY - 1));
  const two = [await pre(body()), await pre(body({ goals: [{ name: "Another" }] }))];
  assert.match(wordsOf(two[0].json.html), /Proposal 10 of 10 today/);
  const done = await Promise.all(two.map((t) => con(t.json.ticket)));
  assert.deepEqual(done.map((d) => d.status === 200).sort(), [false, true], done.map((d) => d.text).join("\n"));
  assert.equal(await redis.get(key), String(GOALS_PROPOSALS_DAY));
  assert.ok((await redis.pttl(key)) > 0);
  const over = await pre(body());
  assert.deepEqual([over.status, /10 times today/.test(over.json.error)], [429, true]);
  assert.equal((await kept()).length, 1);
});

test("a grant that ended, was stopped or changed, or names another project lets nothing through, also between preview and confirm", live, async () => {
  give();
  assert.match((await pre(body({ goals: [{ name: "x", projects: ["ops"] }] }))).json.error, /does not name one of these projects/);
  for (const bad of [{ onWordOf: undefined }, { onWordOf: "  " }]) assert.match((await pre(body(bad))).json.error, /quote what/);
  const ticket = (await pre(body())).json.ticket;
  give({ projects: ["ops"] });
  assert.ok((await con(ticket)).status >= 400, "judged again, under the grant as it is by then");
  give({ actions: ["withdraw"] });
  assert.equal((await pre(body())).status, 403);
  give();
  const late = (await pre(body())).json.ticket;
  await person("agent-grant-stop", { name: "the-agent" });
  assert.ok((await con(late)).status >= 400);
  assert.equal((await pre(body())).status, 403);
  assert.deepEqual(await kept(), []);
});

test("a grant whose last day went by opens nothing", live, async () => {
  const whole = readFileSync(tokensPath, "utf8"), past = Date.now() - 40 * DAY;
  const older = JSON.parse(whole);
  older.tokens.find((t) => t.name === "the-operator").createdAt = new Date(past - DAY).toISOString();
  writeFileSync(tokensPath, JSON.stringify(older), { mode: 0o600 });
  give({ at: new Date(past).toISOString(), until: new Date(past + 30 * DAY).toISOString() });
  const ended = await pre(body());
  writeFileSync(tokensPath, whole, { mode: 0o600 });
  assert.deepEqual([ended.status, /ended on/.test(ended.json.error)], [403, true], ended.text);
});

test("the widest grant answers and changes no goal, and a person has no way to propose", live, async () => {
  give({ projects: ["web", "ops"], actions: ["withdraw", "answer", "report", "tick", "propose"], answersADay: 200, usdADay: 100, ownerDecisions: true });
  const launch = await make(SECRET[0]);
  await both(body());
  const [one] = await kept();
  for (const [name, asked] of Object.entries({ "goal-make": { name: "x" }, "goal-change": { goal: launch, name: "x" }, "goal-help": { goal: launch, helps: launch }, "goal-reached": { goal: launch, on: true }, "goal-end": { goal: launch }, "goal-task": { ref: "github:acme/web#1", goal: launch }, "goal-unmake": { goal: launch },
    "goals-keep": { draft: one.id, keep: ["0"] }, "goals-leave": { draft: one.id }, "goals-undo": { draft: one.id, of: "kept" }, "goals-may": { what: "link", on: true }, "goals-organise": {}, "goals-organise-stop": { draft: one.id } })) assert.equal((await pre(asked, name)).status, 403, name);
  const own = await c.preview("goals-propose", body());
  assert.deepEqual([own.status, /Make your own on Goals/.test(own.json.error)], [409, true]);
  assert.equal((await c.preview("goals-propose", body(), { cookie: c.cookies.viewer })).status, 403);
  const theirs = await cli(["propose", "--name", "x", "--on-word-of", WORD], { role: "operator" });
  assert.match(theirs.err, /Make your own on Goals/);
});

test("no name of a goal that is there stands in anything a session was answered, and no word of a proposal is markup", live, async () => {
  give();
  const [launch, exports_] = [await make(SECRET[0]), await make(SECRET[1])];
  await person("goal-help", { goal: exports_, helps: launch });
  for (const goal of [{ name: SECRET[0] }, { name: "x", helps: [launch] }, { name: "y", helps: [exports_] }, { name: "z", helps: ["g0000000000aa"] }]) await pre(body({ goals: [goal] }));
  await cli(["propose", "--name", "Deep", "--helps", exports_, "--on-word-of", WORD]);
  await cli(["propose", "--name", SECRET[1], "--on-word-of", WORD]);
  assert.ok(answered.length > 30);
  for (const text of answered) for (const word of SECRET) assert.ok(!text.toLowerCase().includes(word.toLowerCase()), text.slice(0, 300));
  const evil = `<img src=x onerror=alert(1)>`;
  await both({ goals: [{ name: evil, why: evil, label: evil }], onWordOf: `${evil} make it` });
  const page = (await c.ask("/goals", { cookie: c.cookies.operator })).text;
  assert.ok(!page.includes("<img src=x") && page.includes("&lt;img src=x"));
});
