import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { hash16 } from "@edgehero/pi-dispatch/fleet-lease";
import { parsePauseWindows, pauseWindowDigest } from "@edgehero/pi-dispatch/pause-windows";
import { PAGES } from "../src/console/pages.mjs";
import { WAIT_MODELS_SHOWN, WAIT_REASONS, explainWait, leversHtml, partsText, topReasons, waitContextOf, waitLinksOf, waitMoreHtml, waitWhy } from "../src/console/wait-words.mjs";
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
	assert.deepEqual(explainWait(paused, ctx("operator")).levers, [{ kind: "page", label: "Edit the pause windows", page: "config", anchor: "cf-pause-windows" }]);
	assert.equal(explainWait(paused, ctx("operator")).freeAt, NOW + 60_000);
});

test("a model wait names every model it tried, what held each and until when, and the first to free up", () => {
	const models = [
		{ ref: "openai/gpt-5.5", blocker: "subscription-quota", freeAt: NOW + 3_600_000 },
		{ ref: "anthropic/claude-opus-5-5", blocker: "cooldown", freeAt: NOW + 600_000 },
		{ ref: "openrouter/x", blocker: "other-class", freeAt: null },
	];
	const ex = explainWait(row({ why: "subscription-quota", bucket: "check", strategy: "random", models, connection: "chatgpt-main", trigger: 4 }), {});
	assert.equal(partsText(ex.blocker), "Its pool: openai/gpt-5.5 subscription used up until 2026-12-08 10:00 UTC; anthropic/claude-opus-5-5 cooling down until 2026-12-08 09:10 UTC; openrouter/x another billing kind, never moved to");
	assert.equal(ex.freeAt, NOW + 600_000, "the earliest of the models that can free up, never another class's");
	assert.ok(ex.levers.some((l) => l.kind === "cli" && l.command === "pi-dispatch auth trial chatgpt-main"));
	const many = Array.from({ length: WAIT_MODELS_SHOWN + 2 }, (_, i) => ({ ref: `openai/m${i}`, blocker: "cooldown", freeAt: null }));
	assert.match(partsText(explainWait(row({ why: "model-cooldown", bucket: "check", strategy: "failover", models: many }), {}).blocker), /; and 2 more$/);
});

test("a blocker the sentence already names is not said twice, and a job past its due has none", () => {
	assert.equal(explainWait(row({ why: "host-slot", host: "mini1" }), {}).blocker, null, "the sentence names the host");
	assert.equal(explainWait(row({ why: "chained", bucket: "run", holder: "gh-0" }), {}).blocker, null, "the sentence names the run");
	assert.equal(partsText(explainWait(row({ why: "host-budget", host: "mini1", budgetWhy: "memory" }), {}).blocker), "Short of memory");
	assert.equal(explainWait(row({ why: "scope-repo", bucket: "due", scope: "0123456789abcdef" }), {}).blocker, null);
	assert.equal(partsText(explainWait(row({ why: "wait-unclear", bucket: "check", streak: 3 }), {}).blocker), "Its wait check answered unreadably 3 times in a row");
	assert.equal(partsText(explainWait(row({ why: "dispatcher-paused", bucket: "pause", dispatcher: "triage" }), {}).blocker), "Dispatcher triage, paused by a person");
	const c = explainWait(row({ why: "subscription-auth", bucket: "check", connection: "claude-max" }), { connections: [{ id: "claude-max", state: "reauth-required" }] });
	assert.equal(partsText(c.blocker), "Subscription claude-max, which needs signing in again");
});

test("levers: pages as links where the reader can open them, a command for an operator only, the row's own button never twice", () => {
	const levers = [{ kind: "page", label: "Change the limit", page: "config", anchor: "cf-scoped-limits" }, { kind: "page", label: "Gone", page: "no-such-page" }, { kind: "cli", label: "Let one job try it now", command: "pi-dispatch auth trial c" }];
	const operator = String(leversHtml(levers, { href, operator: true }));
	assert.match(operator, /<a class="link" href="\/config#cf-scoped-limits">Change the limit<\/a>/);
	assert.ok(!operator.includes("Gone"), "a page the reader cannot open is left out");
	assert.match(operator, /Let one job try it now: <span class="code">pi-dispatch auth trial c<\/span> on its host/);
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
	const { runOutcome } = await import("../src/console/panels/run.mjs");
	const waiting = { rows: [row({ jobId: "gh-q1", why: "scope-repo", bucket: "slot", scope: "0123456789abcdef", limit: 2 })], truncated: false };
	let snapshots = 0;
	const fleet = new Proxy({}, { get: (_t, key) => (key === "waiting" ? async () => waiting : key === "snapshot" ? async () => (snapshots++, {}) : undefined) });
	const data = await loadPageData("run", { id: "gh-q1" }, { fleet, runById: async () => ({ missing: true }) });
	assert.equal(snapshots, 0, "no snapshot for the run page");
	assert.deepEqual(data.waiting, waiting);
	const html = (role) => String(runOutcome({ role, query: { id: "gh-q1" }, data: { waiting, run: { missing: true } } }));
	assert.match(html("operator"), /Why it waits: Its repository&#39;s concurrent limit is full\. A limit on its repository or folder, 2 at once\.<\/p><p>What you can do: <span class="wl__do"><a class="link" href="\/settings#cf-scoped-limits">Change the limit<\/a><\/span><\/p>/);
	assert.match(html("viewer"), /<p>Where an operator changes it: /);
});

test("a paused dispatcher's lever opens that dispatcher; a one-model wait says its time once; a missing file is no proof a row is gone", () => {
	assert.deepEqual(explainWait(row({ why: "dispatcher-paused", bucket: "pause", dispatcher: "triage-b" }), {}).levers, [{ kind: "page", label: "Resume the dispatcher", page: "dispatchers", query: { id: "triage-b" } }]);
	const one = row({ why: "model-cooldown", bucket: "check", strategy: "fixed", models: [{ ref: "openai/a", blocker: "cooldown", freeAt: NOW + 600_000 }] });
	assert.ok(!String(waitMoreHtml(one, { href })).includes("The first frees up"), "one model: its own until says it");
	const missing = waitContextOf({ scopedLimits: { missing: true }, pauseWindows: { missing: true } }, "operator");
	assert.equal(partsText(explainWait(row({ why: "scope-repo", scope: "0123456789abcdef", limit: 1 }), missing).blocker), "A limit on its repository or folder, 1 at once");
	assert.equal(partsText(explainWait(row({ why: "pause-window", bucket: "pause", window: "0123456789abcdef" }), missing).blocker), "A pause window over its repository or folder");
	assert.match(String(waitMoreHtml(row({ why: "scope-repo", scope: "x", limit: 1 }), { href, operator: false })), /Where an operator changes it: /);
	assert.match(String(waitMoreHtml(row({ why: "scope-repo", scope: "x", limit: 1 }), { href, operator: true })), /What you can do: /);
});

test("the Models pool line says how many are at a limit and the rule, never a move across billing kinds it cannot see", async () => {
	const { modelsPools } = await import("../src/console/panels/models.mjs");
	const draw = (candidates) => String(modelsPools({ role: "viewer", data: { models: { randomPools: [{ index: 0, weighted: false, candidates }], cooldowns: [{ ref: "openai/a", kind: "rate-limited", until: NOW + 600_000 }] } } }));
	const one = draw([{ ref: "openai/a", state: "cooling-down", check: {} }, { ref: "anthropic/b", state: "available", check: {} }, { ref: "x/c", state: "policy-refused", check: {} }]);
	assert.match(one, /1 of 3 at a limit \(<span class="code md-ref">openai\/a<\/span> cooling down until <time[^>]*>2026-12-08 09:10 UTC<\/time>\)\. 1 other is free of an observed blocker: a new run draws among them, and a job that drew a limited one before its run started draws again among those of its own billing kind \(never from a subscription to a key, or back\), or waits\./);
	assert.match(draw([{ ref: "openai/a", state: "cooling-down", check: {} }, { ref: "x/c", state: "policy-refused", check: {} }]), /No other candidate is free of a blocker: new runs wait for the first to free up\./, "a candidate that cannot run is no slack");
	assert.ok(!draw([{ ref: "openai/a", state: "available", check: {} }]).includes("at a limit"));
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
	assert.equal(waitNeedsPerson(row({ why: "subscription-quota", bucket: "check", connection: "chatgpt", queuedAt: NOW - WAIT_RETEST_MS + 60_000 }), ctx), null, "the automatic retest is still ahead");
	assert.equal(waitNeedsPerson(row({ why: "subscription-quota", bucket: "check", connection: "chatgpt", queuedAt: NOW - WAIT_RETEST_MS }), ctx), "subscription-used");
	assert.equal(waitNeedsPerson(row({ why: "subscription-quota", bucket: "check", connection: "chatgpt", queuedAt: NOW - WAIT_RETEST_MS }), { connections: ctx.connections }), null, "no clock, no judgement");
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
