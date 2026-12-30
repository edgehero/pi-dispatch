/** Issue #1756: the page a login is signed in on, who reads what of it, and the way to it from every other page. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardText } from "./helpers/card-structure.mjs";
import { drawLogins, LOGINS_DRAW } from "./helpers/logins-goldens.mjs";
import { MODELS_DRAW } from "./helpers/models-goldens.mjs";
import { POOLS_DRAW, drawPools, poolsView } from "./helpers/pools-goldens.mjs";
import { parsePageQuery } from "../src/console/pages.mjs";
import { HOST_AUTH_ACTIONS, authPlanLines, makeHostAuth } from "../src/console/host-auth.mjs";
import { homeSignInLines, signInProblems } from "../src/console/panels/sign-in-lines.mjs";
import { CONNECT_CSS } from "../src/console/connect-css.mjs";
import { needsForAgent } from "../src/console/panels/overview.mjs";

const DAY = 86_400_000;
const STEPS = "/settings/connections/subscriptions/sign-in?host=mini2&amp;connection=claude-own#p-wsia-steps";
const draw = async (name) => String(await (LOGINS_DRAW[name] ?? MODELS_DRAW[name])());
const part = (html, id) => { const from = html.indexOf(`id="${id}"`); if (from < 0) return ""; const next = html.slice(from + 1).search(/<(?:section|div) id="p-/); return html.slice(from, next < 0 ? undefined : from + 1 + next); };
const inner = (html, id) => text(part(html, id).replace(/^[^>]*>/, "")).trim();
const text = (html) => html.replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1");

test("the address names a login by its machine and id, both or neither", () => {
  const of = (query) => parsePageQuery("connections-sign-in", new URLSearchParams(query));
  assert.deepEqual({ ...of("host=mini2&connection=claude-own").query }, { host: "mini2", connection: "claude-own" });
  assert.deepEqual({ ...of("").query }, {});
  for (const query of ["host=mini2", "connection=claude-own", "host=../x&connection=a", "host=mini2&connection=%3Cb%3E", "token=x"]) { const { refusal } = of(query); assert.equal(typeof refusal, "string", query); assert.doesNotMatch(refusal, /<b>|\.\.\/x/); }
});

test("an operator reads each day with the first to end on top, and the steps of the login the button opened", async () => {
  const html = await draw("connections-sign-in-soon.operator"), when = text(part(html, "p-wsia-when"));
  assert.match(when, /Claude, own docs and Nightly tests Sun to Wed in 1 to 4 days, expected Sign in now .*Google .*in 5 days, expected Sign in again .*Claude, work .*in 24 days Sign in again .*ChatGPT .*Renews itself mini1 does it Sign in again/);
  assert.match(when, /Anthropic can end it 3 days sooner/);
  // With the steps open the page is about that one login; without them it is about every one.
  for (const id of ["p-wsia-before", "p-wsia-msg"]) assert.equal(inner(html, id), "", id);
  assert.match(inner(html, "p-wsia-how"), /What its provider asks of you.*Claude.*One approval, and one code/); assert.doesNotMatch(inner(html, "p-wsia-how"), /ChatGPT|Google/);
  const days = await draw("connections-sign-in-days.operator");
  assert.match(inner(days, "p-wsia-before"), /^Before it ends Claude, own ends between Sun and Wed docs and Nightly tests use it\. Sign in now, and nothing waits\. Sign in now/);
  assert.match(inner(days, "p-wsia-msg"), /^The message on your phone/); assert.match(inner(days, "p-wsia-how"), /Claude.*ChatGPT.*Google AI Ultra/);
  const steps = part(html, "p-wsia-steps");
  assert.match(text(steps), /Claude, own goes on working while you do this.*Sign in at claude\.ai.*Bring back the code it shows.*mini2 checks it If it is the same account.*Cancel, a wrong code or 5 minutes without an answer change nothing/);
  assert.match(steps, /<form class="act" data-action="host-auth-login" data-at-once[^>]*><input type="hidden" name="host" value="mini2"><input type="hidden" name="connection" value="claude-own">/);
  assert.equal(html.match(/data-host-login-box/g).length, 1);
});

test("a viewer and an agent read the days and nothing to press, and a read-only console no steps", async () => {
  for (const name of ["connections-sign-in-soon.viewer", "connections-sign-in-agent.viewer", "connections-sign-in-readonly.operator"]) {
    const html = await draw(name), main = html.slice(html.indexOf("<main"));
    assert.match(text(main), /in 1 to 4 days/, name); assert.doesNotMatch(main, /data-host-login-box|data-action=|Sign in now</, name);
  }
  const agent = text((await draw("connections-sign-in-agent.viewer")).split("<main")[1]);
  assert.doesNotMatch(agent, /mini1|mini2|Claude, own|Nightly tests/); assert.match(agent, /claude-own/);
  assert.doesNotMatch(text(await draw("connections-sign-in-soon.viewer")), /Claude, own/, "a name is an operator's");
});

test("each state says what is true of it", async () => {
  const of = async (name, id = "p-wsia-steps") => text(part(await draw(`connections-sign-in-${name}.operator`), id));
  assert.match(await of("chatgpt"), /ChatGPT goes on working.*Sign in at OpenAI.*Bring back the address it ends on only from another computer or a phone: on mini1 itself it goes on by itself/);
  assert.match(await of("chatgpt", "p-wsia-paste"), /The last page does not open\. That is right Copy its whole address/);
  assert.match(await of("google"), /Google may log and review.*Sign in at Google/); assert.match(await of("google", "p-wsia-when"), /Expected 17 Jul it still works/);
  assert.equal((await of("soon", "p-wsia-paste")).includes("does not open"), false, "Claude shows a code");
  assert.match(await of("out"), /Claude, own is signed out/); assert.match(await of("out"), /3 jobs wait for it\./);
  assert.match(await of("out-quiet"), /Claude, own is signed out docs and Nightly tests use it\. No job waits for it yet\./);
  assert.match(await of("older"), /mini2's worker takes no sign-in from the console.*On mini2 one command does the same\. Or on the host .*pi-dispatch auth login claude-own.*Upgrade mini2/);
  assert.match(await of("unknown"), /Claude, own stops until this is done.*logs the login out until the new sign-in is done/, "an earlier release throws the old one away, so it is asked first");
  assert.doesNotMatch(part(await draw("connections-sign-in-unknown.operator"), "p-wsia-steps"), /data-at-once/);
  assert.match(await of("unknown", "p-wsia-when"), /Not known when it ends Sign in again/);
  assert.match(await of("away"), /mini2 keeps the sign-in, so it has to be on.*Open mini2/);
  assert.match(await of("gone"), /This login is not here now It was taken out/); assert.match(await of("unread"), /Not every machine's logins could be read/);
});

test("Subscriptions, System and Models lead to the steps, in the days before and once it is out", async () => {
  const subs = part(await draw("connections-subscriptions-soon.operator"), "p-wlgc-each");
  assert.match(text(subs), /Signed in until 11 Aug Sign in again.*Sign in before Sun 19 Jul Sign in now.*Renews its sign-in itself Sign in again.*Signed in until 23 Jul Sign in again/);
  assert.ok(subs.includes(`href="${STEPS}"`)); assert.doesNotMatch(subs, /host-auth-login/);
  const look = async (name) => part(await draw(name), "p-wsc-look");
  const soon = await look("system-sign-in-soon.operator");
  assert.match(text(soon), /Claude, own ends between Fri and Mon docs and Nightly tests use it\. Sign in now, and nothing waits\..*Sign in now/); assert.ok(soon.includes(`href="${STEPS}"`));
  assert.match(text(await look("system-sign-in-out-quiet.operator")), /Claude, own is signed out docs and Nightly tests use it\. No job waits for it yet\./);
  const out = text(await look("system-sign-in-out.operator"));
  assert.match(out, /Claude, own needs signing in again/); assert.doesNotMatch(out, /No job waits/, "said once"); assert.ok((await look("system-sign-in-out.operator")).includes(`href="${STEPS}"`));
  assert.doesNotMatch(await look("system-sign-in-soon.viewer"), /<a class="btn[^>]*sign-in/);
  const agent = await look("system-sign-in-soon-agent.viewer"); assert.match(text(agent), /A subscription ends between Fri and Mon/); assert.doesNotMatch(agent, /mini2|claude-own/);
  const home = part(await draw("overview-sign-in-soon.operator"), "p-whc-work"); assert.match(text(home), /Claude, own ends between Fri and Mon\. docs and Nightly tests use it\. Sign in now, and nothing waits\./); assert.ok(home.includes(`href="${STEPS}"`));
  assert.doesNotMatch(part(await draw("overview-sign-in-soon.viewer"), "p-whc-work"), /Claude, own|<a class="btn[^>]*sign-in/);
  const models = await draw("models-sign-in-soon.operator"); assert.match(text(models), /Sign in before Fri 9 Oct/); assert.ok(models.includes(`href="${STEPS}"`));
});

test("System's Needs a look says nothing where every login is well, or nobody read any", async () => {
  for (const logins of [() => {}, (s) => { Object.assign(s, { state: "unavailable", partial: true, connections: [], hosts: undefined }); }]) assert.doesNotMatch(await drawLogins({ page: "system", logins }), /signed out|sign-in ends|ends between/);
  const view = (rows) => ({ role: "agent", now: 1000 * DAY, data: { connections: { subscriptionAuth: { state: "ready", connections: rows } } } });
  const out = (id) => ({ id, provider: "anthropic", ownerHost: "m", state: "disconnected", loginEnds: null });
  assert.equal(signInProblems(view([out("a"), out("b")]), [{ kind: "subscription-sign-in", count: 2 }]).length, 1, "an agent's wait names no login, and is said once");
});

const planned = (more = {}) => ({ state: "planned", reason: "ready", digest: "d", sealKeyId: "0123456789abcdef", plan: { step: "start", connection: "claude-own", provider: "anthropic", state: "connected", boundSec: 300, busy: false }, ...more });
const asked = ({ got = planned(), rows = [], changed = null, busy = null, fails = false } = {}) => HOST_AUTH_ACTIONS.find((a) => a.name === "host-auth-login").preview({ host: "mini2", connection: "claude-own" }, { session: { name: "kim" }, a: { hostRequests: { askHost: async () => got }, hostAuth: { pinLine: () => changed, pin: () => {}, busyOn: () => busy }, fleet: { subscriptionAuth: async () => { if (fails) throw new Error("down"); return { connections: rows }; } } } });

test("a sign-in starts at the press only where nothing is lost by it", async () => {
  const keeps = [{ id: "claude-own", ownerHost: "mini2", loginEnds: null }];
  const kept = await asked({ rows: keeps });
  assert.equal(kept.extra.atOnce, true); assert.match(kept.summary.join(" "), /the sign-in it has stays until the new one works: running jobs go on, and new ones start/);
  for (const [why, options] of Object.entries({ "an earlier release": { rows: [{ id: "claude-own", ownerHost: "mini2" }] }, "another machine's": { rows: [{ ...keeps[0], ownerHost: "mini1" }] }, "not read": { fails: true } })) {
    const got = await asked(options); assert.equal(got.extra.atOnce, false, why); assert.match(got.summary.join(" "), /logs it out until the sign-in finishes/, why);
  }
  assert.equal((await asked({ got: planned({ plan: { ...planned().plan, state: "reauth-required" } }) })).extra.atOnce, true, "one that is out has nothing to lose");
  const key = await asked({ rows: keeps, changed: "Its key changed" }); assert.deepEqual([key.extra.atOnce, key.danger], [false, true], "a changed key is read first");
  assert.doesNotMatch(authPlanLines("host-auth-login", { host: "m", connection: "c", plan: { ...planned().plan, state: "disconnected" } }).join(" "), /logs it out/);
});

test("one sign-in at a time on a machine: who is at it, and until when at most", async () => {
  const busy = { state: "refused", reason: "login-busy" };
  assert.match((await asked({ got: busy, busy: { person: "sam", connection: "claude-team", until: Date.UTC(2026, 0, 1, 15, 36) } })).refusal, /^sam is signing in to claude-team on mini2, until 15:36 UTC at most/);
  assert.match((await asked({ got: busy, busy: { person: "kim", connection: "claude-own", until: 0 } })).refusal, /^You are signing in/);
  assert.match((await asked({ got: busy })).refusal, /A sign-in is already under way on mini2/);
  let at = 0; const auth = makeHostAuth({ now: () => at, hostRequests: {} });
  auth.started({ person: "sam", host: "mini2", connection: "c", session: "a".repeat(32), keyId: null });
  assert.deepEqual([auth.busyOn("mini2")?.person, auth.busyOn("mini1")], ["sam", null]); at = 300_000; assert.equal(auth.busyOn("mini2"), null, "its five minutes are over");
});

const SIGN = { page: "connections-sign-in", query: "host=mini2&connection=claude-own" }, end = (now, from, to = from) => ({ basis: "expected", from: now + from * DAY, to: now + to * DAY });
const button = (html, words) => new RegExp(`<a class="btn[^"]*"[^>]*>(?:<svg[^>]*><use[^>]*></use></svg>)?${words}`).test(html);

test("ends soon is a yellow clock and signed out a red triangle, wherever a login is named", async () => {
  const at = async (name, id) => part(await draw(name), id);
  for (const html of [await at("connections-sign-in-days.operator", "p-wsia-before"), await at("system-sign-in-soon.operator", "p-wsc-look"), await draw("models-sign-in-soon.operator")]) assert.match(html, /class="mk mk--soon"[^>]*aria-label="Ends soon"/);
  // Models says it in its Needs a look, with the way to the steps, and to a viewer without it (issue #1756).
  const look = part(String(await POOLS_DRAW["pools-sign-in-soon.operator"]()), "p-wpls-look"), watched = part(String(await POOLS_DRAW["pools-sign-in-soon.viewer"]()), "p-wpls-look");
  for (const html of [look, watched]) { assert.match(html, /mk mk--soon/); assert.match(text(html), /claude-work ends between Fri and Mon/); }
  assert.match(look, /href="\/settings\/connections\/subscriptions\/sign-in\?host=[^"]*#p-wsia-steps"/); assert.ok(button(look, "Sign in now")); assert.equal(button(watched, "Sign in now"), false);
  assert.doesNotMatch(text(part(String(await POOLS_DRAW["pools-populated.operator"]()), "p-wpls-look")), / ends /);
  assert.match(await at("system-sign-in-out-quiet.operator", "p-wsc-look"), /class="mk mk--fix"[^>]*aria-label="Signed out"/);
  const foot = await at("connections-subscriptions-soon.operator", "p-wlgc-each"); assert.match(foot, /lgc-e--soon"><span><span class="mk mk--soon" aria-hidden="true">/);
  const out = part(await drawLogins({ logins: (s, { row }) => { Object.assign(row("claude-own"), { state: "reauth-required", loginEnds: null }); } }), "p-wlgc-each"); assert.match(out, /lgc-e--out"><span><span class="mk mk--fix" aria-hidden="true">/); assert.doesNotMatch(out, /mk--soon/);
  assert.match(part(await draw("connections-sign-in-out-quiet.operator"), "p-wsia-when"), /pbar tone-failed/);
});

test("Models: a login that is out is said once, also when no pool draws on it, and the rest has a page with something on it", async () => {
  const look = async (change, over = {}) => part(String(await drawPools("models", { ...over, view: poolsView({ ...over.of, change }) })), "p-wpls-look");
  const titles = (html) => [...html.matchAll(/<li[^>]*>.*?<\/li>/gs)].map((m) => text(m[0]));
  // Claude is out here and its pools say so: no second line of the same thing.
  const once = titles(await look(() => {}));
  assert.equal(once.filter((line) => /sign/i.test(line)).length, 1, JSON.stringify(once));
  // No Claude model in any pool: nothing above speaks for it, and it does not go quiet the day it ends.
  const none = { of: { pools: { default: { cheap: { candidates: ["openrouter/deepseek/deepseek-v4", "openrouter/qwen/qwen4"] } } }, entries: [], drawn: [] }, entries: [] };
  const alone = await look(() => {}, none);
  assert.match(text(alone), /claude-work is signed out/); assert.ok(button(alone, "Sign in")); assert.doesNotMatch(text(alone), /Nothing now/);
  // What stops a model stands before what will: a sign-in that ends in some days comes after the plan that is out.
  const soon = (id) => (view) => { const [first] = view.subscriptionAuth.connections; view.subscriptionAuth.connections.push(...id.map((one) => ({ ...first, id: one, state: "connected", loginEnds: { basis: "expected", from: view.now + DAY, to: view.now + 4 * DAY } }))); };
  const order = titles(await look(soon(["claude-two"])));
  assert.match(order[0], /sign/i); assert.match(order.at(-1), /claude-two ends between/);
  // More than three: the rest is on the page that has every sign-in, never at a part of Models in full that says nothing of them.
  const many = await look(soon(["c1", "c2", "c3", "c4", "c5"]));
  assert.match(many, /3 more in <a class="link" href="\/settings\/connections\/subscriptions\/sign-in">Signing in again<\/a>\./); assert.doesNotMatch(many, /p-wm2-states/);
});

test("the line that opens the rest of a long list is a line to press, with no triangle of the browser's", () => {
  assert.match(CONNECT_CSS, /\.mrow-more > summary \{ list-style: none; cursor: pointer;[^}]*padding: 10px 0;/); assert.match(CONNECT_CSS, /\.mrow-more > summary::-webkit-details-marker \{ display: none; \}/);
});

test("no sign-in is called well that nobody read, and one that nobody could tell of can be signed in", async () => {
  const before = async (logins) => inner(await drawLogins({ page: "connections-sign-in", logins }), "p-wsia-before");
  assert.match(await before(() => {}), /No sign-in needs you now/);
  assert.match(await before((s) => { s.partial = true; }), /No sign-in that could be read needs you now/);
  assert.match(await before((s) => { for (const c of s.connections) c.state = "unknown"; }), /Whether a sign-in needs you is not known/);
  assert.match(await before((s, { row, now }) => { row("chatgpt-main").state = "unknown"; row("claude-own").loginEnds = end(now, 1, 4); }), /Sign in now.*Not every login could be read, so one may be missing/);
  for (const state of ["unknown", "adapter-unavailable"]) {
    const html = await drawLogins({ logins: (s, { row }) => { Object.assign(row("claude-own"), { state, loginEnds: undefined }); } });
    assert.ok(part(html, "p-wlgc-each").includes(`href="${STEPS}"`), state);
    assert.match(inner(await drawLogins({ ...SIGN, logins: (s, { row }) => { Object.assign(row("claude-own"), { state, loginEnds: undefined }); } }), "p-wsia-steps"), /Sign in to Claude, own.*Start/, state);
  }
});

test("a machine that is off is opened, and one that runs and no longer has the login is not said to be off", async () => {
  const away = await draw("connections-sign-in-away.operator");
  assert.ok(button(part(away, "p-wsia-when"), "Open mini2")); assert.doesNotMatch(part(away, "p-wsia-when"), /connection=claude-own/);
  const gone = await drawLogins({ ...SIGN, logins: (s, { row }) => { Object.assign(row("claude-own"), { state: "other-host", quota: undefined, credit: undefined, loginEnds: undefined }); delete s.hosts.mini2.logins["claude-own"]; } });
  assert.match(inner(gone, "p-wsia-steps"), /mini2 runs and does not say that it has this login/); assert.doesNotMatch(gone, /has to be on|connection=claude-own#/);
  // It runs, and what it published came damaged.
  const torn = inner(await drawLogins({ ...SIGN, logins: (s, { row }) => { Object.assign(row("claude-own"), { state: "other-host", quota: undefined, credit: undefined, loginEnds: undefined }); s.hosts.mini2 = null; } }), "p-wsia-steps");
  assert.match(torn, /What mini2 says of its logins could not be read/); assert.doesNotMatch(torn, /has to be on|not heard from/);
});

test("jobs that wait for a login: a viewer and an agent get no way to sign in, and an agent still hears of every other that ends soon", async () => {
  const look = part(await draw("system-sign-in-out.viewer"), "p-wsc-look");
  assert.match(text(look), /claude-own needs signing in again/); assert.equal(button(look, "Sign in"), false); assert.equal(button(look, "Open Connections"), true);
  const now = 1000 * DAY, row = (id, more) => ({ id, provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "m", state: "connected", loginEnds: end(now, 1, 4), ...more });
  const s = { subscriptionAuth: { state: "ready", connections: [row("a", { state: "reauth-required", loginEnds: null }), row("b"), row("c", { state: "disconnected", loginEnds: null })] } };
  const copy = needsForAgent({ ...s, personWaits: [{ kind: "subscription-sign-in", id: "a", host: "m", count: 2 }] }, now);
  assert.doesNotMatch(JSON.stringify(copy), /"[abcm]"/, "no login and no machine is in it");
  const got = signInProblems({ role: "agent", now, data: { snapshot: { subscriptionAuth: s.subscriptionAuth, ...copy } } }, copy.personWaits);
  assert.deepEqual(got.map((it) => it.kind).sort(), ["subscription-ends", "subscription-sign-in"], "the one jobs wait for is said by its wait");
  // Two machines may each have a login of one id: a wait for the one says nothing of the other.
  const both = { role: "operator", now, data: { connections: { subscriptionAuth: { state: "ready", connections: [row("a", { state: "disconnected", loginEnds: null, ownerHost: "m2" })] } } } };
  assert.equal(signInProblems(both, [{ kind: "subscription-sign-in", id: "a", host: "m1", count: 1 }]).length, 1);
  assert.equal(signInProblems(both, [{ kind: "subscription-sign-in", id: "a", host: "m2", count: 1 }]).length, 0);
});

test("twelve logins: Home and Before it ends stop at three, and the page with steps open stays short", async () => {
  const many = (now, state) => Array.from({ length: 12 }, (_, n) => ({ id: `claude-${n}`, provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "m", state, loginEnds: state === "connected" ? end(now, 1, 4) : null }));
  const now = 1000 * DAY, home = (state) => String(homeSignInLines({ role: "operator", now, data: { connections: { subscriptionAuth: { state: "ready", connections: many(now, state) } } } }, []));
  assert.equal(home("connected").match(/fl__h tone-attention/g).length, 4); assert.match(text(home("connected")), /9 more logins to sign in to/);
  assert.equal(home("disconnected").match(/fl__h tone-failed/g).length, 4, "one that is out is red, and so is the line for more of them");
  // The one that is out comes before the ones that only end soon, wherever its row stands.
  const mixed = { role: "operator", now, data: { connections: { subscriptionAuth: { state: "ready", connections: [...many(now, "connected"), { ...many(now, "disconnected")[0], id: "out" }] } } } };
  assert.match(text(String(homeSignInLines(mixed, []))).trim(), /^out is signed out/); assert.deepEqual(signInProblems(mixed, []).map((it) => it.kind).slice(0, 2), ["subscription-sign-in", "subscription-ends"]);
  const all = (s, { now: at }) => { for (const c of s.connections) c.loginEnds = end(at, 1, 4); };
  const before = part(await drawLogins({ page: "connections-sign-in", logins: (s, more) => { const own = more.row("claude-own"); for (let n = 1; n <= 8; n += 1) { s.connections.push({ ...own, id: `claude-${n}` }); s.hosts.mini2.logins[`claude-${n}`] = { provider: "anthropic", ownerHost: "mini2" }; } all(s, more); } }), "p-wsia-before");
  assert.equal(before.match(/<li>/g).length, 3); assert.match(text(before), /more logins, in the list above, with what uses each\./);
  // Three jobs wait for one of the many: that number stays, and an agent is not promised what its list leaves out.
  const crowd = (role) => drawLogins({ page: "connections-sign-in", role, logins: (s, more) => { const own = more.row("claude-own"); for (let n = 1; n <= 8; n += 1) { s.connections.push({ ...own, id: `claude-${n}` }); s.hosts.mini2.logins[`claude-${n}`] = { provider: "anthropic", ownerHost: "mini2" }; } all(s, more); Object.assign(own, { state: "reauth-required", loginEnds: null }); }, work: (s) => { s.waiting = { at: 0, rows: [1, 2, 3].map((n) => ({ jobId: `gh-${n}`, queue: "pi-jobs", why: "login-signed-out", known: true, bucket: "check", connection: "claude-own", owner: "mini2", host: "mini2" })), scheduled: [], byBucket: {}, byQueue: [], truncated: false }; } });
  assert.match(text(part(await crowd("operator"), "p-wsia-before")), /3 jobs wait for it\./);
  const agents = text(part(await crowd("agent"), "p-wsia-before")); assert.match(agents, /more logins, in the list above\./); assert.doesNotMatch(agents, /what uses each/);
  const twelve = (more) => drawLogins({ page: "connections-sign-in", ...more, logins: (s, tools) => { const own = tools.row("claude-own"); for (let n = 1; n <= 8; n += 1) { s.connections.push({ ...own, id: `claude-${n}` }); s.hosts.mini2.logins[`claude-${n}`] = { provider: "anthropic", ownerHost: "mini2" }; } all(s, tools); } });
  const folded = part(await twelve(), "p-wsia-when"); assert.match(text(folded), / 8 more /); assert.equal(folded.split("<details")[0].match(/<li>/g).length, 4);
  const pages = [["twelve that end soon", await twelve()], ["twelve and the steps", await twelve(SIGN)], ...await Promise.all(["twelve", "soon", "chatgpt", "google", "out", "older"].map(async (name) => [name, await draw(`connections-sign-in-${name}.operator`)]))];
  for (const [name, page] of pages) {
    const main = page.split("<main")[1].split("</main>")[0].replace(/<([a-z]+)[^>]*class="sr"[^>]*>[^<]*<\/\1>/g, " ").replace(/<div data-host-login-done hidden>[^]*?<\/section>/, " ").replace(/<details class="mrow-more">[^]*?<\/details>/, " ");
    const words = text(main).split(" ").filter((w) => /[A-Za-z0-9]/.test(w)).length;
    assert.ok(words <= 330, `${name}: ${words} words`);
  }
});

test("what a page says and offers follows what was read: the deployment, the machine a job waits on, the release, and which logins want a person", async () => {
  // Nobody read the deployment: no button, and the steps say why.
  const own = (s, { row, now }) => { row("claude-own").loginEnds = end(now, 1, 4); };
  const unread = await drawLogins({ ...SIGN, logins: own, deps: { fleet: { snapshot: async () => { throw new Error("down"); }, parkedCount: async () => 0, workTitles: async () => ({ titles: {}, openedBy: {} }) } } });
  assert.match(inner(unread, "p-wsia-steps"), /The deployment could not be read, so nothing can be asked of mini2 now\. Reload to try again/);
  assert.equal(part(unread, "p-wsia-when").includes("connection=claude-own"), false, "no way to steps that cannot be taken");
  // Three jobs wait for the login of this machine, and none for another machine's of the same id.
  const outOf = (host) => drawLogins({ ...SIGN, logins: (s, { row }) => { Object.assign(row("claude-own"), { state: "reauth-required", loginEnds: null }); }, work: (s) => { s.waiting = { at: 0, rows: [1, 2, 3].map((n) => ({ jobId: `gh-${n}`, queue: "pi-jobs", why: "login-signed-out", known: true, bucket: "check", connection: "claude-own", owner: host, host })), scheduled: [], byBucket: {}, byQueue: [], truncated: false }; } });
  assert.match(inner(await outOf("mini2"), "p-wsia-steps"), /3 jobs wait for it/); assert.match(inner(await outOf("mini1"), "p-wsia-steps"), /No job waits for it yet/);
  // The jobs that wait are said too where its machine takes no sign-in from here.
  assert.match(inner(await drawLogins({ ...SIGN, logins: (s, { row }) => { Object.assign(row("claude-own"), { state: "reauth-required", loginEnds: null }); }, work: (s) => { Object.assign(s.hostBudgets[1], { version: "5.8.1", hostRequests: null, caps: [], capsSeen: true }); } }), "p-wsia-steps"), /docs and Nightly tests use it\. No job waits for it yet\..*takes no sign-in from the console/);
  // A worker of an earlier release throws the old sign-in away, so its jobs do wait.
  const google = inner(await drawLogins({ page: "connections-sign-in", query: "host=mini1&connection=ultra-main", logins: (s, { row, now }) => { delete row("ultra-main").loginEnds; row("ultra-main").estimatedGrantEndAt = now + DAY / 2; } }), "p-wsia-steps");
  assert.match(google, /Its jobs wait while you sign in/); assert.doesNotMatch(google, /nothing waits/);
  // Of many logins the one that ends soon has a card on Subscriptions, wherever its row stands.
  const front = await drawLogins({ logins: (s, { row, now }) => { const one = row("claude-own"); for (let n = 1; n <= 8; n += 1) { s.connections.push({ ...one, id: `claude-${n}`, name: `Spare ${n}` }); s.hosts.mini2.logins[`claude-${n}`] = { provider: "anthropic", ownerHost: "mini2" }; } s.connections.at(-1).loginEnds = end(now, 1, 4); } });
  assert.match(part(front, "p-wlgc-each"), /connection=claude-8#/);
  assert.match(text(await draw("connections-sign-in-days.operator")), /30 days after its last renewal/);
  // The same words beside the day in a login's own details: OpenAI counts from the last renewal, and the others from the sign-in.
  const chatgpt = await drawLogins({ logins: (s, { row, now }) => { row("chatgpt-main").loginEnds = end(now, 1); row("claude-own").loginEnds = end(now, 1, 4); } });
  assert.match(text(chatgpt), /expected, 30 days after its last renewal/); assert.match(text(chatgpt), /expected, 30 days after the sign-in/);
  // An agent reads the same of a login on a worker of an earlier release, whose jobs do wait.
  const old = needsForAgent({ subscriptionAuth: { state: "ready", connections: [{ id: "g", provider: "google-ai-ultra", adapter: "google-ai-ultra", ownerHost: "m", state: "connected", estimatedGrantEndAt: 1000.5 * DAY }] } }, 1000 * DAY);
  const heard = signInProblems({ role: "agent", now: 1000 * DAY, data: { snapshot: { subscriptionAuth: { state: "ready", connections: [] }, ...old } } }, []);
  assert.equal(heard.length, 1); assert.match(String(heard[0].small), /^Its jobs wait while you sign in\.$/);
});

test("what a machine can't do from here is said with what helps, and a bar ends at thirty days", async () => {
  const steps = async (options) => part(await drawLogins({ ...SIGN, ...options }), "p-wsia-steps");
  const old = (s) => { Object.assign(s.hostBudgets[1], { hostRequests: null, caps: [], capsSeen: true }); };
  assert.match(text(await steps({ work: (s) => { s.hostBudgets[1].sealKeyId = null; } })), /publishes no seal key, so no sign-in is started from here/);
  assert.match(await steps({ work: old, deps: { browserLogin: () => ({ host: "mini2", policyFile: "/p.json" }) } }), /data-login-box/, "on the console's own machine it can be done right here");
  assert.doesNotMatch(await steps({ work: old, deps: { browserLogin: () => ({ host: "mini1", policyFile: "/p.json" }) } }), /data-login-box/);
  const chatgpt = { page: "connections-sign-in", query: "host=mini1&connection=chatgpt-main" };
  assert.match(inner(await drawLogins(chatgpt), "p-wsia-paste"), /The last page does not open/);
  assert.equal(inner(await drawLogins({ ...chatgpt, work: (s) => { Object.assign(s.hostBudgets[0], { hostRequests: null, caps: [], capsSeen: true }); } }), "p-wsia-paste"), "", "nothing to paste where no sign-in starts");
  const long = part(await drawLogins({ page: "connections-sign-in", logins: (s, { row, now }) => { row("claude-own").loginEnds = end(now, 400, 403); } }), "p-wsia-when");
  assert.match(long, /pbar__fill" width="100\.0%"/); assert.doesNotMatch(long, /width="1[0-9]{2}\.[1-9]|width="[2-9][0-9]{2}/);
});

test("the console says until when a sign-in holds as soon as it worked", async () => {
  const now = Date.UTC(2027, 0, 1), s = "a".repeat(32), read = async (ends) => { const auth = makeHostAuth({ now: () => now, hostRequests: { readLogin: async () => ({ record: { connection: "c", site: null, state: "done", frames: [], ask: null, outcome: { t: "done", state: "connected", ...(ends === undefined ? {} : { ends }) } } }) } }); auth.started({ person: "kim", host: "m", connection: "c", session: s, keyId: null }); return (await auth.read({ person: "kim", host: "m", session: s })).until; };
  assert.equal(await read({ basis: "expected", from: now + 27 * DAY, to: now + 30 * DAY }), "signed in until 31 Jan, expected");
  assert.equal(await read({ basis: "said", from: now + 26 * DAY, to: now + 29 * DAY }), "signed in until 30 Jan");
  assert.equal(await read({ basis: "renews", from: now + 30 * DAY, to: now + 30 * DAY }), "signed in, and renews its sign-in itself");
  assert.equal(await read({ basis: "unknown", from: null, to: null }), "signed in. When that ends is not known"); assert.equal(await read(undefined), undefined, "an earlier release names no day");
});

test("no page says that no job waits for a login where the waiting jobs were not read whole (#1756)", async () => {
  const out = (s, { row, now }) => { Object.assign(row("claude-own"), { state: "reauth-required", loginEnds: null, outSince: now - 60_000 }); };
  const reads = { whole: (s) => { s.waiting = { at: 0, rows: [], scheduled: [], byBucket: {}, byQueue: [], truncated: false }; }, "not read": (s) => { s.waiting = null; }, "not reached": (s) => { s.waiting = { unreachable: true }; }, "in part": (s) => { s.waiting = { at: 0, rows: [], scheduled: [], byBucket: {}, byQueue: [], truncated: true }; } };
  for (const page of ["connections-sign-in", "overview", "system"]) for (const [how, work] of Object.entries(reads)) {
    const text = cardText(String(await drawLogins({ page, logins: out, work })));
    if (how === "whole") assert.match(text, /No job waits for it yet\./, `${page}, ${how}`);
    else { assert.match(text, /A person has to sign in again\./, `${page}, ${how}`); assert.doesNotMatch(text, /No job waits/, `${page}, ${how}`); }
  }
  const agent = cardText(String(await drawLogins({ page: "connections-sign-in", role: "agent", logins: out, work: reads.whole })));
  assert.doesNotMatch(agent, /No job waits/, "an agent's copy does not say which login a job waits for");
});
