import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { BUDGET_RECHECK_MS } from "@edgehero/pi-dispatch/host-budget";
import { hash16 } from "@edgehero/pi-dispatch/fleet-lease";
import { parsePauseWindows, pauseWindowDigest } from "@edgehero/pi-dispatch/pause-windows";
import { PAGES } from "../src/console/pages.mjs";
import { BUDGET_ASKS_AGAIN, START_NOW_WHYS, WAIT_MODELS_SHOWN, WAIT_REASONS, explainWait, leversHtml, partsText, topReasons, waitActionsOf, waitContextOf, waitForAgent, waitLinksOf, waitMoreHtml, waitNeedsPerson, waitWhy } from "../src/console/wait-words.mjs";
import { START_NOW_SKIP_OF } from "../src/job-actions.mjs";
import { PAGE_PATHS } from "../src/console/addresses.mjs";
import { waitingSentence } from "../src/console/panels/overview.mjs";
import { waitingLine } from "../src/console/actions.mjs";

// Issue #1298: one set of words for a job that waits: that it waits, what holds it, when that frees up, and what a
// person can do. These hold the table closed against the worker's vocabulary and every page, the chat and the CLI to it.

const NOW = Date.UTC(2026, 11, 8, 9, 0);
const row = (o) => ({ jobId: "gh-1", queue: "pi-jobs", state: "delayed", bucket: "slot", known: true, untilAt: NOW + 60_000, dueAt: NOW + 60_000, ...o });
const LINKS = waitLinksOf(PAGE_PATHS);
const href = (name, query) => (Object.hasOwn(LINKS, name) ? `/${name}${query ? `?${new URLSearchParams(query)}` : ""}` : null);

test("every reason the worker records has its words here: a phrase, whether it clears by itself, and what a person can do", () => {
	assert.deepEqual(Object.keys(WAIT_REASONS).sort(), Object.keys(DEFER_WHYS).sort());
	for (const [why, entry] of Object.entries(WAIT_REASONS)) {
		assert.ok(typeof entry.short === "string" && entry.short.length > 0 && !/[\u2014]/.test(entry.short), why);
		assert.equal(typeof entry.selfClears, "boolean", why);
		const levers = entry.levers(row({ why, bucket: DEFER_WHYS[why].bucket, trigger: 2, host: "mini1", holder: "gh-0", connection: "chatgpt-main", scope: "0123456789abcdef" }));
		for (const lever of levers) {
			assert.ok(["page", "cli"].includes(lever.kind), `${why}: ${lever.kind}`);
			if (lever.kind === "page") assert.ok(Object.hasOwn(PAGES, lever.page), `${why}: ${lever.page} is a console page`);
			if (lever.anchor !== undefined) assert.match(lever.anchor, /^[a-z][a-z0-9-]*$/, why);
		}
	}
});

test("the why is the worker's own sentence, the same on every page, in the preview and as text", () => {
	const r = row({ why: "retry", bucket: "retry", attempt: 2, attempts: 3 });
	assert.equal(partsText(waitWhy(r)), "Attempt 2 of 3 at 2026-12-08 09:01 UTC");
	assert.equal(waitingLine(r).text, partsText(waitWhy(r)));
	assert.equal(String(waitingSentence(r)), String(waitingLine(r).bar));
	assert.equal(partsText(waitWhy(row({ why: "brand-new", known: false, bucket: "unknown" }))), "Recorded reason: brand-new, no explanation yet");
	assert.equal(partsText(waitWhy(row({ bucket: "due", dueAt: NOW - 60_000, why: "host-slot" }))), "Due since 2026-12-08 08:59 UTC; no worker has taken it");
	assert.equal(partsText(waitWhy(row({ why: "host-slot", bucket: "slot", host: undefined }))), "Waiting for a free slot", "a placeholder the row lacks says the bucket's title");
	assert.equal(waitWhy(null), null);
});

test("a limit row and a pause window are named from the page's own copy of the file, by their references, operators only", () => {
	const limits = [{ scope: "github:acme/web", concurrent: 2 }];
	const windows = parsePauseWindows(JSON.stringify({ windows: [{ scope: "acme/web", from: "22:00", to: "06:00" }] }), "pw.json");
	const ctx = (role) => waitContextOf({ scopedLimits: { limits }, pauseWindows: { windows } }, role);
	const repo = row({ why: "scope-repo", scope: hash16("github:acme/web"), limit: 2 });
	assert.equal(partsText(explainWait(repo, ctx("operator")).blocker), "The limit github:acme/web, 2 at once");
	assert.equal(partsText(explainWait(repo, ctx("viewer")).blocker), "A limit on its repository or folder, 2 at once", "a viewer reads the kind, never the scope");
	assert.equal(partsText(explainWait({ ...repo, scope: "ffffffffffffffff" }, ctx("operator")).blocker), "A limit row no longer in the file, 2 at once");
	assert.equal(partsText(explainWait({ ...repo, scope: "ffffffffffffffff" }, waitContextOf({ scopedLimits: { unreadable: "EACCES" } }, "operator")).blocker), "A limit on its repository or folder, 2 at once", "an unread file is no proof the row is gone");
	const paused = row({ why: "pause-window", bucket: "pause", window: pauseWindowDigest(windows[0]) });
	assert.equal(partsText(explainWait(paused, ctx("operator")).blocker), "The pause window acme/web 22:00 to 06:00 UTC");
	assert.equal(partsText(explainWait({ ...paused, window: "0000000000000000" }, ctx("operator")).blocker), "A pause window no longer in this console's copy of the file");
	assert.deepEqual(explainWait(paused, ctx("operator")).levers, [{ kind: "page", label: "Edit the pause windows", page: "settings-defaults", anchor: "p-wdfc-xwin" }]);
	assert.equal(explainWait(paused, ctx("operator")).freeAt, NOW + 60_000);
});

test("a model wait names every model it tried, what held each and until when, and the first to free up", () => {
	const models = [
		{ ref: "openai/gpt-5.5", blocker: "subscription-quota", freeAt: NOW + 3_600_000 },
		{ ref: "anthropic/claude-opus-5-5", blocker: "cooldown", freeAt: NOW + 600_000 },
		{ ref: "openrouter/x", blocker: "other-class", freeAt: null },
	];
	const ex = explainWait(row({ why: "subscription-quota", bucket: "check", strategy: "random", models, connection: "chatgpt-main", trigger: 4 }), {});
	// Issue #1340: a subscription wait names its subscription first; a pool's other models follow.
	assert.equal(partsText(ex.blocker), "Subscription chatgpt-main; its pool: openai/gpt-5.5 subscription used up until 2026-12-08 10:00 UTC; anthropic/claude-opus-5-5 cooling down until 2026-12-08 09:10 UTC; openrouter/x another billing kind, never moved to");
	assert.equal(partsText(explainWait(row({ why: "model-cooldown", bucket: "check", strategy: "random", models }), {}).blocker).startsWith("Its pool: openai/gpt-5.5"), true, "a model wait still leads with its models");
	assert.equal(ex.freeAt, NOW + 600_000, "the earliest of the models that can free up, never another class's");
	assert.ok(ex.levers.some((l) => l.kind === "cli" && l.command === "pi-dispatch auth trial chatgpt-main"));
	const many = Array.from({ length: WAIT_MODELS_SHOWN + 2 }, (_, i) => ({ ref: `openai/m${i}`, blocker: "cooldown", freeAt: null }));
	assert.match(partsText(explainWait(row({ why: "model-cooldown", bucket: "check", strategy: "failover", models: many }), {}).blocker), /; and 2 more$/);
});

test("a blocker the sentence already names is not said twice, and a job past its due has none", () => {
	assert.equal(explainWait(row({ why: "host-slot", host: "mini1" }), {}).blocker, null, "the sentence names the host");
	assert.equal(explainWait(row({ why: "chained", bucket: "run", holder: "gh-0" }), {}).blocker, null, "the sentence names the run");
	assert.equal(partsText(explainWait(row({ why: "host-budget", host: "mini1", budgetWhy: "memory" }), {}).blocker), "Short of memory. Asks again about every 9 seconds and keeps its place");
	assert.equal(partsText(explainWait(row({ why: "host-budget", host: "mini1" }), {}).blocker), BUDGET_ASKS_AGAIN, "what it is short of was not recorded");
	assert.ok(BUDGET_ASKS_AGAIN.includes(` ${BUDGET_RECHECK_MS / 1000} seconds `), "the worker's own interval");
	assert.equal(explainWait(row({ why: "scope-repo", bucket: "due", scope: "0123456789abcdef" }), {}).blocker, null);
	assert.equal(partsText(explainWait(row({ why: "wait-unclear", bucket: "check", streak: 3 }), {}).blocker), "Its wait check answered unreadably 3 times in a row");
	// Issue #1340: a dispatcher's id is an operator's name, as a trigger's is.
	assert.equal(partsText(explainWait(row({ why: "dispatcher-paused", bucket: "pause", dispatcher: "triage" }), { role: "operator" }).blocker), "Dispatcher triage, paused by a person");
	assert.equal(partsText(explainWait(row({ why: "dispatcher-paused", bucket: "pause", dispatcher: "triage" }), {}).blocker), "Its dispatcher, paused by a person");
	const c = explainWait(row({ why: "subscription-auth", bucket: "check", connection: "claude-max" }), { connections: [{ id: "claude-max", state: "reauth-required" }] });
	assert.equal(partsText(c.blocker), "Subscription claude-max, which needs signing in again");
});

test("issue #1593: a wait for a plan's usage says that the worker could not read it and which connection, and an agent reads the kind", () => {
	const r = row({ why: "subscription-usage", bucket: "check", connection: "claude-main", strategy: "random", models: [{ ref: "anthropic/claude-opus-5-5", blocker: "subscription-usage", freeAt: null }, { ref: "openai/gpt-5.5", blocker: "cooldown", freeAt: NOW + 600_000 }] });
	assert.equal(partsText(waitWhy(r)), "The worker could not read how much of its subscription's plan is used, so it does not start yet. Asks again at 2026-12-08 09:01 UTC");
	const said = explainWait(r, { role: "viewer" });
	assert.match(partsText(said.blocker), /^Subscription claude-main; .*claude-opus-5-5.*the worker could not read its plan's usage/);
	assert.deepEqual([said.selfClears, said.levers.map((lever) => lever.command ?? lever.page)], [true, ["connections-subscriptions", "pi-dispatch auth usage claude-main"]]);
	const agent = waitForAgent(r, {});
	assert.match(agent.says, /could not read/);
	assert.ok(!JSON.stringify(agent).includes("claude-main"));
});

test("issue #1605: a job whose login is signed out waits for a person, says which login, and says so no more once somebody signed in", () => {
	const r = row({ why: "login-signed-out", bucket: "check", connection: "chatgpt-two", strategy: "fixed", models: [{ ref: "openai/gpt-6.1-sol", blocker: "login-signed-out", freeAt: null }] });
	assert.match(partsText(waitWhy(r)), /signed out\. It goes on by itself once a person signs in again/);
	const out = { connections: [{ id: "chatgpt-two", state: "reauth-required" }], now: NOW };
	const said = explainWait(r, { ...out, role: "operator" });
	assert.equal(partsText(said.blocker), "Waits for a person to sign in to chatgpt-two");
	assert.equal(partsText(explainWait({ ...r, giveUpAt: NOW + 7 * 86_400_000 }, out).blocker), "Waits for a person to sign in to chatgpt-two. If nobody does that, the job ends at 2026-12-15 09:00 UTC");
	assert.deepEqual([said.selfClears, said.levers.map((lever) => lever.command ?? lever.page)], [false, ["connections-subscriptions", "pi-dispatch auth login chatgpt-two"]]);
	assert.deepEqual([waitNeedsPerson(r, out), waitNeedsPerson(r, {}), waitNeedsPerson({ ...r, connection: undefined }, out)], ["subscription-sign-in", "subscription-sign-in", null], "the worker looked, so no status is needed");
	assert.equal(waitNeedsPerson(r, { connections: [{ id: "chatgpt-two", state: "connected" }] }), null, "signed in since: the next look starts it");
	assert.equal(partsText(explainWait({ ...r, giveUpAt: NOW + 7 * 86_400_000 }, { connections: [{ id: "chatgpt-two", state: "connected" }], now: NOW }).blocker), "Goes on within minutes, signed in again to chatgpt-two", "and nothing says that it waits for a person");
	const agent = waitForAgent(r, out);
	assert.equal(agent.needsPerson, "subscription-sign-in");
	assert.equal(agent.holds, "Waits for a person to sign in to chatgpt-two", "an agent reads the login's id and nothing else of it");
});

test("levers: pages as links where the reader can open them, a command for an operator only, the row's own button never twice", () => {
	const levers = [{ kind: "page", label: "Change the limit", page: "settings-defaults", anchor: "p-wdfc-xlim" }, { kind: "page", label: "Gone", page: "no-such-page" }, { kind: "cli", label: "Let one job try it now", command: "pi-dispatch auth trial c" }];
	const operator = String(leversHtml(levers, { href, operator: true }));
	assert.match(operator, /<a class="link" href="\/settings-defaults#p-wdfc-xlim">Change the limit<\/a>/);
	assert.ok(!operator.includes("Gone"), "a page the reader cannot open is left out");
	assert.match(operator, /Let one job try it now: <span class="code">pi-dispatch auth trial c<\/span> on its machine/);
	assert.ok(!String(leversHtml(levers, { href })).includes("pi-dispatch auth"), "a viewer is given no command");
	assert.equal(leversHtml([], { href }), null);
	const chained = row({ why: "chained", bucket: "run", holder: "gh-0" });
	assert.match(String(waitMoreHtml(chained, { href })), /Open the run it waits for/);
	assert.equal(waitMoreHtml(chained, { href, drop: (l) => l.page === "run" }), null, "nothing left to add");
});

test("In line's phrase per bucket: the top reasons by count, the rest counted", () => {
	const rows = [row({ why: "wait-hold", bucket: "check" }), row({ why: "wait-hold", bucket: "check" }), row({ why: "deferred-start", bucket: "check" }), row({ why: "model-cooldown", bucket: "check" })];
	assert.deepEqual(topReasons(rows, 2), { top: [{ short: "held on a wait check", count: 2 }, { short: "dated", count: 1 }], rest: 1 });
	assert.deepEqual(topReasons([row({ bucket: "slot", why: undefined })], 2).top, [{ short: "waiting for a free slot", count: 1 }]);
});

// ── The review's fixes (#1305) ──────────────────────────────────────────────────────────────────────────────────────

test("a queued job's run page loads the waiting jobs alone (no snapshot) and says why it waits; a viewer is told where it is changed", async () => {
	const { loadPageData } = await import("../src/console/pages.mjs");
	const { runState } = await import("../src/console/panels/run-live.mjs");
	const waiting = { rows: [row({ jobId: "gh-q1", why: "scope-repo", bucket: "slot", scope: "0123456789abcdef", limit: 2 })], truncated: false };
	let snapshots = 0;
	const fleet = new Proxy({}, { get: (_t, key) => (key === "waiting" ? async () => waiting : key === "snapshot" ? async () => (snapshots++, {}) : undefined) });
	const data = await loadPageData("run", { id: "gh-q1" }, { fleet, runById: async () => ({ missing: true }) });
	assert.equal(snapshots, 0, "no snapshot for the run page");
	assert.deepEqual(data.waiting, waiting);
	const html = (role) => String(runState({ role, query: { id: "gh-q1" }, data: { waiting, run: { missing: true } } }));
	assert.match(html("operator"), /Why it waits: Its repository&#39;s concurrent limit is full\. A limit on its repository or folder, 2 at once\.<\/span><\/p><div class="tk__acts"><a class="btn btn--sm" href="\/settings\/defaults#p-wdfc-xlim">Change the limit<\/a><\/div>/);
	assert.match(html("viewer"), />Where an operator changes it: /);
});

test("a paused dispatcher's lever opens that dispatcher; a one-model wait says its time once; a missing file is no proof a row is gone", () => {
	assert.deepEqual(explainWait(row({ why: "dispatcher-paused", bucket: "pause", dispatcher: "triage-b" }), {}).levers, [{ kind: "page", label: "Resume the dispatcher", page: "dispatchers", query: { id: "triage-b" } }]);
	const one = row({ why: "model-cooldown", bucket: "check", strategy: "fixed", models: [{ ref: "openai/a", blocker: "cooldown", freeAt: NOW + 600_000 }] });
	assert.ok(!String(waitMoreHtml(one, { href })).includes("The first frees up"), "one model: its own until says it");
	const missing = waitContextOf({ scopedLimits: { missing: true }, pauseWindows: { missing: true } }, "operator");
	assert.equal(partsText(explainWait(row({ why: "scope-repo", scope: "0123456789abcdef", limit: 1 }), missing).blocker), "A limit on its repository or folder, 1 at once");
	assert.equal(partsText(explainWait(row({ why: "pause-window", bucket: "pause", window: "0123456789abcdef" }), missing).blocker), "A pause window");
	// Issue #1586: a dispatcher's decision waits under a window over everything, and is told of no repository or folder.
	const everything = { scope: "*", from: "22:00", to: "06:00", tz: "UTC", fromMin: 1320, toMin: 360 };
	const held = row({ why: "pause-window", bucket: "pause", window: pauseWindowDigest(everything) });
	const said = (role) => partsText(explainWait(held, waitContextOf({ pauseWindows: { windows: [everything] } }, role)).blocker);
	assert.equal(said("viewer"), "A pause window over everything");
	assert.match(said("operator"), /^The pause window \* 22:00 to 06:00 UTC$/);
	assert.match(String(waitMoreHtml(row({ why: "scope-repo", scope: "x", limit: 1 }), { href, operator: false })), /Where an operator changes it: /);
	assert.match(String(waitMoreHtml(row({ why: "scope-repo", scope: "x", limit: 1 }), { href, operator: true })), /What you can do: /);
});

test("the Models pool line says how many are left out and until when, and the rule: never a move from a plan onto a key it cannot see", async () => {
	const { modelsPools } = await import("../src/console/panels/models.mjs");
	const draw = (candidates) => String(modelsPools({ role: "viewer", data: { models: { randomPools: [{ index: 0, weighted: false, candidates }], cooldowns: [{ ref: "openai/a", kind: "rate-limited", until: NOW + 600_000 }] } } }));
	const one = draw([{ ref: "openai/a", state: "cooling-down", check: {} }, { ref: "anthropic/b", state: "available", check: {} }, { ref: "x/c", state: "policy-refused", check: {} }]);
	assert.match(one, /2 of 3 are left out now; the others keep their shares\./);
	assert.match(one, /Cooling down until <time[^>]*>2026-12-08 09:10 UTC<\/time>/);
	assert.match(one, /One that drew a model that then reached its limit before it started draws again among those paid the same way, never from a plan onto a key, or back\./);
	assert.match(draw([{ ref: "openai/a", state: "cooling-down", check: {} }, { ref: "x/c", state: "policy-refused", check: {} }]), /Every model is left out now, so a new run waits for the first that frees\./, "a candidate that cannot run is no slack");
	assert.match(draw([{ ref: "openai/a", state: "available", check: {} }]), /No model is left out now\./);
});

// ── The review's fixes (#1306) ──────────────────────────────────────────────────────────────────────────────────────

test("one person-only rule for Needs you, In line and the chat: a sign-in a person must renew never reads as clearing itself", async () => {
	const { waitNeedsPerson, waitForAgent, WAIT_RETEST_MS, WAIT_UNCLEAR_NEEDS_STREAK } = await import("../src/console/wait-words.mjs");
	const { SUBSCRIPTION_RETEST_MS } = await import("../../worker/src/subscription-quota.mjs");
	assert.equal(WAIT_RETEST_MS, SUBSCRIPTION_RETEST_MS, "the worker's own retest period");
	assert.equal(WAIT_UNCLEAR_NEEDS_STREAK, 3);
	const ctx = { now: NOW, connections: [{ id: "claude-max", state: "reauth-required" }, { id: "chatgpt", state: "connected", quota: { state: "exhausted", until: null } }] };
	const auth = row({ why: "subscription-auth", bucket: "check", connection: "claude-max" });
	assert.equal(waitNeedsPerson(auth, ctx), "subscription-sign-in");
	assert.deepEqual([explainWait(auth, ctx).selfClears, explainWait(auth, ctx).short], [false, "on a sign-in a person must renew"]);
	assert.deepEqual([waitForAgent(auth, ctx).selfClears, waitForAgent(auth, ctx).needsPerson], [false, "subscription-sign-in"], "the chat says what Needs you says");
	// Issue #1340: judged by how long the subscription has been used up (`exhaustedSince`), never by the job's age.
	const used = (since) => ({ ...ctx, connections: [ctx.connections[0], { id: "chatgpt", state: "connected", quota: { state: "exhausted", until: null, exhaustedSince: since } }] });
	const quota = (queuedAt) => row({ why: "subscription-quota", bucket: "check", connection: "chatgpt", queuedAt });
	assert.equal(waitNeedsPerson(quota(NOW - 60_000), used(NOW - WAIT_RETEST_MS + 60_000)), null, "the automatic retest is still ahead");
	assert.equal(waitNeedsPerson(quota(NOW - 60_000), used(NOW - WAIT_RETEST_MS)), "subscription-used", "a job queued a minute ago on a subscription used up six hours");
	assert.equal(waitNeedsPerson(quota(NOW - 7 * 3_600_000), used(NOW - 60_000)), null, "a job queued 7 hours ago meets a subscription refused a minute ago: no retest has run");
	assert.equal(waitNeedsPerson(quota(NOW - 5 * 3_600_000), used(NOW - 9 * 3_600_000)), "subscription-used", "a retest that failed 3 hours ago, a job queued 5 hours ago");
	assert.equal(waitNeedsPerson(quota(NOW - 7 * 3_600_000), ctx), null, "an older worker publishes no exhaustedSince: nothing is claimed");
	assert.equal(waitNeedsPerson(quota(NOW), used(NOW - WAIT_RETEST_MS)), "subscription-used");
	assert.equal(waitNeedsPerson(quota(NOW), { connections: used(NOW - WAIT_RETEST_MS).connections }), null, "no clock, no judgement");
	assert.equal(waitNeedsPerson(quota(NOW), used(NOW + 60_000)), null, "a since in the future is no proof");
});

test("an agent is given pages, never a command that names a subscription, so the chat's answer is no outside text", async () => {
	const { waitForAgent } = await import("../src/console/wait-words.mjs");
	const { holdsOutsideText } = await import("../src/chat-service.mjs");
	const { waitingForAgent } = await import("../src/tool-reads.mjs");
	const quota = row({ why: "subscription-quota", bucket: "check", connection: "chatgpt-main", trigger: 1 });
	const agent = waitForAgent(quota, {});
	assert.ok(agent.canDo.length > 0 && agent.canDo.every((c) => typeof c.page === "string" && !("command" in c)));
	assert.ok(!JSON.stringify(agent).includes("chatgpt-main"), "no connection id reaches the agent");
	assert.equal(holdsOutsideText(waitingForAgent({ rows: [quota], truncated: false }, {})), false, "the conversation stays clean");
});

// ── Issue #1340: found on main after #1298 ──────────────────────────────────────────────────────────────────────────

test("a subscription wait the worker wrote with its model names the subscription and its state first: a sign-in a person must renew never reads as renewing itself, and has no time it frees up", async () => {
	const { waitForAgent } = await import("../src/console/wait-words.mjs");
	const ctx = { now: NOW, role: "operator", connections: [{ id: "claude-max", state: "reauth-required" }] };
	// What #1304's worker writes on every subscription wait (`modelWaitOf`): the one model its subscription held.
	const auth = row({ why: "subscription-auth", bucket: "check", connection: "claude-max", strategy: "fixed", models: [{ ref: "anthropic/claude-opus-5-5", blocker: "subscription-auth", freeAt: NOW + 240_000 }], untilAt: NOW + 240_000 });
	const ex = explainWait(auth, ctx);
	assert.equal(partsText(ex.blocker), "Subscription claude-max, which needs signing in again");
	assert.equal(ex.freeAt, null, "a look-again time is not when a block only a person lifts lifts");
	assert.equal(ex.nextLookAt, NOW + 240_000);
	const agent = waitForAgent(auth, ctx);
	assert.deepEqual([agent.holds, agent.freeAt, agent.needsPerson], ["A subscription, which needs signing in again", null, "subscription-sign-in"]);
	// A pool's other models follow, and the one its sign-in holds is not said to be renewing.
	const pool = { ...auth, strategy: "random", models: [...auth.models, { ref: "anthropic/claude-sonnet-5-5", blocker: "cooldown", freeAt: NOW + 600_000 }] };
	assert.equal(partsText(explainWait(pool, ctx).blocker), "Subscription claude-max, which needs signing in again; its pool: anthropic/claude-opus-5-5 its sign-in must be renewed; anthropic/claude-sonnet-5-5 cooling down until 2026-12-08 09:10 UTC");
	// A sign-in that renews itself keeps its time.
	const renewing = { ...ctx, connections: [{ id: "claude-max", state: "connected" }] };
	assert.deepEqual([partsText(explainWait(auth, renewing).blocker), explainWait(auth, renewing).freeAt, explainWait(auth, renewing).selfClears], ["Subscription claude-max", NOW + 240_000, true]);
});

test("a connection's owner row is read before another host's view of it", () => {
	const quota = { state: "exhausted", until: null, exhaustedSince: NOW - 7 * 3_600_000 };
	const sub = row({ why: "subscription-quota", bucket: "check", connection: "chatgpt" });
	const ctx = (connections) => ({ now: NOW, connections });
	assert.equal(waitNeedsPerson(sub, ctx([{ id: "chatgpt", state: "other-host", quota: { state: "available" } }, { id: "chatgpt", state: "connected", quota }])), "subscription-used");
	assert.equal(waitNeedsPerson(sub, ctx([{ id: "chatgpt", state: "connected", quota }, { id: "chatgpt", state: "other-host" }])), "subscription-used");
	assert.equal(waitNeedsPerson(row({ why: "subscription-auth", bucket: "check", connection: "chatgpt" }), ctx([{ id: "chatgpt", state: "other-host" }, { id: "chatgpt", state: "reauth-required" }])), "subscription-sign-in");
});

test("a wait the console cannot explain is not said to clear by itself, and the agent reads when each job was queued and no dispatcher id", async () => {
	const { waitForAgent } = await import("../src/console/wait-words.mjs");
	for (const r of [row({ why: "brand-new-reason", known: false, bucket: "unknown" }), row({ why: null, known: false, bucket: "none" }), row({ why: null, known: false, bucket: "unknown", pausedUnknown: true })]) {
		assert.equal(explainWait(r, {}).selfClears, null, JSON.stringify(r));
		assert.equal(waitForAgent(r, {}).selfClears, null);
	}
	assert.equal(explainWait(row({ why: "retry", bucket: "retry" }), {}).selfClears, true);
	assert.equal(waitForAgent(row({ why: "retry", bucket: "retry", queuedAt: NOW - 3_600_000 }), {}).queuedAt, NOW - 3_600_000);
	const paused = row({ why: "dispatcher-paused", bucket: "pause", dispatcher: "triage-b" });
	const agent = waitForAgent(paused, {});
	assert.ok(!JSON.stringify(agent).includes("triage-b"), JSON.stringify(agent));
	assert.deepEqual(agent.canDo.map((c) => c.label), ["Resume the dispatcher"]);
	assert.deepEqual(explainWait(paused, { role: "viewer" }).levers[0].query, { id: "triage-b" }, "a person's link still opens that dispatcher");
});

test("a retest or a person's trial claimed since restarts the six hours, so a retest under way is never one that failed; one that met the limit again drops its trial", () => {
	const quota = row({ why: "subscription-quota", bucket: "check", connection: "chatgpt" });
	const ctx = (q) => ({ now: NOW, connections: [{ id: "chatgpt", state: "connected", quota: { state: "exhausted", until: null, trialAvailable: false, ...q } }] });
	const H = 3_600_000;
	assert.equal(waitNeedsPerson(quota, ctx({ exhaustedSince: NOW - 6 * H - 5 * 60_000, trialClaimedAt: NOW - 5 * 60_000 })), null, "the retest claimed five minutes ago is still running");
	assert.equal(waitNeedsPerson(quota, ctx({ exhaustedSince: NOW - 13 * H, trialClaimedAt: NOW - 7 * H })), "subscription-used", "a retest that ended with no answer six hours ago, and none since");
	assert.equal(waitNeedsPerson(quota, ctx({ exhaustedSince: NOW - 7 * H, trialClaimedAt: null })), "subscription-used", "a retest that met the limit again dropped its trial");
	assert.equal(waitNeedsPerson(quota, ctx({ exhaustedSince: NOW - 7 * H, trialClaimedAt: NOW + H })), null, "a claim in the future is no proof");
	assert.equal(explainWait(quota, ctx({ exhaustedSince: NOW - 7 * H })).short, "on a subscription used up six hours or more");
});

test("the chat's model times: a model a sign-in only a person can renew holds has no time it frees up", async () => {
	const { waitingForAgent } = await import("../src/tool-reads.mjs");
	const models = [{ ref: "anthropic/claude-opus-5-5", blocker: "subscription-auth", freeAt: NOW + 240_000 }, { ref: "openai/gpt-5.5", blocker: "cooldown", freeAt: NOW + 600_000 }];
	const auth = row({ why: "subscription-auth", bucket: "check", connection: "claude-max", strategy: "random", models });
	const read = (state) => waitingForAgent({ at: NOW, rows: [auth], truncated: false }, { now: NOW, role: "agent", connections: [{ id: "claude-max", state }] }).jobs[0].models.map((m) => m.freeAt);
	assert.deepEqual(read("reauth-required"), [null, NOW + 600_000]);
	assert.deepEqual(read("connected"), [NOW + 240_000, NOW + 600_000], "a sign-in renewing itself keeps its time");
});

test("a queued job's run page reads the subscriptions' state when its wait names a connection, and says a sign-in to renew as one", async () => {
	const { loadPageData } = await import("../src/console/pages.mjs");
	const { runState } = await import("../src/console/panels/run-live.mjs");
	const models = [{ ref: "anthropic/claude-opus-5-5", blocker: "subscription-auth", freeAt: NOW + 240_000 }, { ref: "openai/gpt-5.5", blocker: "cooldown", freeAt: NOW + 600_000 }];
	const waiting = { rows: [row({ jobId: "gh-q2", why: "subscription-auth", bucket: "check", connection: "claude-max", strategy: "random", models })], truncated: false };
	const status = { state: "ready", partial: false, connections: [{ id: "claude-max", state: "reauth-required" }] };
	let asked = 0;
	const fleet = { waiting: async () => waiting, subscriptionAuth: async () => (asked++, status) };
	const data = await loadPageData("run", { id: "gh-q2" }, { fleet, runById: async () => ({ missing: true }) });
	assert.deepEqual([asked, data.waitingSubscriptions], [1, status]);
	const out = String(runState({ role: "operator", now: NOW, query: { id: "gh-q2" }, data }));
	assert.match(out, /Subscription <span class="code">claude-max<\/span>, which needs signing in again; its pool: /);
	assert.ok(!out.includes("renewing"), out);
	// A wait that names no subscription asks nothing more.
	const other = { rows: [row({ jobId: "gh-q3", why: "host-slot" })], truncated: false };
	await loadPageData("run", { id: "gh-q3" }, { fleet: { waiting: async () => other, subscriptionAuth: async () => assert.fail("not asked") }, runById: async () => ({ missing: true }) });
	// A read that fails says the connection by its id, never a state it did not read.
	const failed = await loadPageData("run", { id: "gh-q2" }, { fleet: { waiting: async () => waiting, subscriptionAuth: async () => { throw new Error("down"); } }, runById: async () => ({ missing: true }) });
	assert.equal(failed.waitingSubscriptions.state, "unavailable");
});

// ── Issues #1338, #1339, #1336, #1337 ────────────────────────────────────────────────────────────────────────────────

test("a size that fits no slot says the job's size and the host's limit it does not fit, with the levers that exist (#1338)", () => {
	const host = explainWait(row({ why: "size-never-fits", host: "build3", memMiB: 8192, cpuCenti: 200, fit: "memory", fitBy: "host", fitLimit: 4096 }), { role: "operator" });
	assert.equal(partsText(host.blocker), "Needs 8 GiB of memory; build3's job budget gives at most 4 GiB");
	assert.deepEqual(host.levers.map((l) => [l.label, l.page, l.anchor ?? null]), [["Open build3", "host", null], ["Change its project's size", "settings-defaults", "p-wdfc-xlim"], ["See the other machines", "fleet", null]]);
	const own = explainWait(row({ why: "size-never-fits", host: "build3", trigger: 2, memMiB: 8192, cpuCenti: 200, fit: "memory", fitBy: "host", fitLimit: 4096 }), { role: "operator" });
	assert.deepEqual(own.levers.map((l) => [l.label, l.page]).slice(1, 3), [["Change its project's size", "settings-defaults"], ["Edit its trigger", "trigger-edit"]], "its trigger may set the size too (#1610)");
	const share = explainWait(row({ why: "size-never-fits", host: "build3", memMiB: 2048, cpuCenti: 150, fit: "cpu", fitBy: "share", fitLimit: 100 }));
	assert.equal(partsText(share.blocker), "Needs 1.5 CPUs; its project's share of build3 gives at most 1 CPU");
	assert.equal(share.levers[1].label, "Change its project's size or share");
	assert.equal(partsText(explainWait(row({ why: "size-never-fits", memMiB: 1536, cpuCenti: 100, fit: "memory", fitBy: "host", fitLimit: 1024 })).blocker), "Needs 1536 MiB of memory; this machine's job budget gives at most 1 GiB");
	// Issue #1605: only this host has the login a person chose for it, so no other can take it. An agent reads that and no name.
	const alone = { why: "size-never-fits", host: "build3", connection: "far", memMiB: 8192, cpuCenti: 200, fit: "memory", fitBy: "host", fitLimit: 4096 };
	const only = explainWait(row(alone), { role: "operator" });
	assert.equal(partsText(only.why), "Its size fits no slot on build3, the only machine with the login it runs on");
	assert.equal(partsText(only.blocker), "Needs 8 GiB of memory; build3's job budget gives at most 4 GiB; login far is on this machine alone");
	assert.deepEqual(only.levers.map((l) => l.label), ["Open build3", "Change its project's size", "See the subscription"]);
	assert.equal(partsText(explainWait(row(alone), { role: "agent" }).blocker), "Needs 8 GiB of memory; build3's job budget gives at most 4 GiB; its login is on this machine alone");
	// An older worker's record names none of the numbers: today's sentence alone, nothing guessed.
	const older = explainWait(row({ why: "size-never-fits", host: "build3" }));
	assert.equal(older.blocker, null);
	assert.equal(partsText(older.why), "Its size fits no slot on build3; another machine may take it");
	assert.equal(explainWait(row({ why: "size-never-fits", memMiB: 8192, cpuCenti: 200, fit: "disk", fitBy: "host", fitLimit: 1 })).blocker, null);
});

test("newer-release says what is newer, its versions where known, and the release the host runs; the host page is the lever (#1339)", () => {
	const job = explainWait(row({ why: "newer-release", bucket: "ready", host: "build3", newer: "job-data", declared: 19, reads: 18, release: "5.6.0" }));
	assert.equal(partsText(job.blocker), "Its job data was written by a newer pi-dispatch (version 19; this machine reads up to 18). build3 runs pi-dispatch 5.6.0");
	assert.deepEqual(job.levers.map((l) => l.page), ["host", "updates"], "the host's page, never a command on this page");
	assert.equal(job.levers.some((l) => l.kind === "cli"), false);
	const settings = explainWait(row({ why: "newer-release", bucket: "ready", newer: "settings", release: "5.6.0" }));
	assert.equal(partsText(settings.blocker), "The settings overlay was written by a newer pi-dispatch, version not known. This machine runs pi-dispatch 5.6.0");
	// An older worker's record names no kind: the host alone, as before.
	assert.equal(partsText(explainWait(row({ why: "newer-release", bucket: "ready", host: "build3" })).blocker), "Machine build3");
	assert.equal(partsText(explainWait(row({ why: "newer-release", bucket: "ready", host: "build3", newer: "x" })).blocker), "Machine build3");
});

test("Upgrade is a newer-release row's own lever where this console's release is newer than its host's and the page may ask it (#1339, #1293 PR 8)", () => {
	const r = row({ why: "newer-release", bucket: "ready", host: "build3", newer: "job-data", declared: 17, reads: 16, release: "5.6.0" });
	const ctx = { upgradeTo: "5.7.0", hostVersion: () => null, canAsk: () => true };
	assert.deepEqual(waitActionsOf(r, ctx), [{ action: "host-upgrade", label: "Upgrade build3 to 5.7.0", fields: [["host", "build3"], ["version", "5.7.0"]] }]);
	assert.deepEqual(waitActionsOf(r), [], "a page that passes nothing offers nothing");
	assert.deepEqual(waitActionsOf(r, { ...ctx, upgradeTo: "5.6.0" }), [], "not newer than what the host runs");
	assert.deepEqual(waitActionsOf(r, { ...ctx, upgradeTo: "5.5.0" }), [], "never a going back");
	assert.deepEqual(waitActionsOf(r, { ...ctx, canAsk: () => false }), [], "a host the page may not ask (a viewer, a read-only console, a worker that takes no requests)");
	assert.deepEqual(waitActionsOf(r, { ...ctx, upgradeTo: "latest" }), [], "an exact release only");
	// A record from before #1339 names no release: the host's registry row says what it runs.
	const older = row({ why: "newer-release", bucket: "ready", host: "build3" });
	assert.deepEqual(waitActionsOf(older, { ...ctx, hostVersion: (h) => (h === "build3" ? "5.6.1" : null) }).map((a) => a.label), ["Upgrade build3 to 5.7.0"]);
	assert.deepEqual(waitActionsOf(older, ctx), [], "neither the record nor the row says what it runs");
	assert.deepEqual(waitActionsOf(row({ why: "newer-release", bucket: "ready", release: "5.6.0" }), ctx), [], "no host, no button");
	assert.deepEqual(waitActionsOf({ ...r, bucket: "due" }, ctx), [], "past its due the record says nothing of now");
	// An agent is never offered the action: its levers are pages.
	assert.ok(waitForAgent(r).canDo.every((d) => typeof d.page === "string"));
});

test("Start now and Clear cooldown are the row's own levers where its wait takes them, and an agent is given the page (#1336, #1337)", () => {
	assert.deepEqual({ ...START_NOW_WHYS }, { ...START_NOW_SKIP_OF }, "the pages offer exactly what the planner takes");
	for (const why of Object.keys(START_NOW_WHYS)) {
		const r = row({ why, bucket: DEFER_WHYS[why].bucket, trigger: 1 });
		assert.deepEqual(waitActionsOf(r), [{ action: "start-now", label: "Start now", fields: [["jobId", "gh-1"], ["queue", "pi-jobs"]] }], why);
		assert.ok(explainWait(r).levers.some((l) => l.page === "run" && l.query?.id === "gh-1" && l.label === "Open its run"), why);
		assert.deepEqual(waitForAgent(r).canDo.find((d) => d.label === "Open its run"), { label: "Open its run", page: `${PAGE_PATHS.run}?id=gh-1` }, `${why}: the agent names the page`);
	}
	for (const r of [row({ why: "wait-hold", bucket: "due" }), row({ why: "wait-hold", known: false }), row({ why: "wait-hold", state: "waiting" }), row({ why: "wait-after", bucket: "check" }), row({ why: "host-slot" })]) assert.deepEqual(waitActionsOf(r), [], JSON.stringify(r));
	const cooling = row({ why: "model-cooldown", bucket: "check", models: [{ ref: "openai/gpt-a", blocker: "window", freeAt: null }, { ref: "anthropic/claude-b", blocker: "cooldown", freeAt: NOW + 60_000 }, { ref: "openai/gpt-c", blocker: "cooldown", freeAt: null }] });
	assert.deepEqual(waitActionsOf(cooling), [{ action: "cooldown-clear", label: "Clear cooldown", fields: [["model", "anthropic/claude-b"]] }], "the first cooling model, in the order the wait looked");
	assert.ok(explainWait(cooling).levers.some((l) => l.page === "models-all" && l.anchor === "p-wm2-cool"));
	assert.equal(waitForAgent(cooling).canDo.some((d) => d.page.endsWith("#p-wm2-cool")), true);
});
