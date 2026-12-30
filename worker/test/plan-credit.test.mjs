import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import { join } from "node:path";
import { UNSIGNED_CONNECTION_FIELDS, parseAuthConnections } from "../src/auth-policy.mjs";
import { authBindingSignature } from "../src/auth-connections.mjs";
import { envKeyOrSlotOf, envValueProblem } from "../src/env-registry.mjs";
import { forwardEnvList } from "../src/config.mjs";
import { loginsRowDigest } from "../src/merge-policy.mjs";
import { CYCLE_EDGE_MS, CREDIT_ENDS_ITSELF, CREDIT_WHYS, creditCycle, creditKeyNameOf, creditOf, creditRefusalOf, creditVerdict, isCreditKeyName, neverOnCredit, ownCapMicros, spentMicrosOf } from "../src/plan-credit.mjs";
import { makeCreditKeys } from "../src/plan-credit-keys.mjs";
import { keyMark } from "../src/plan-credit-runtime.mjs";
import { isReservedEnvName, parseTriggers } from "../src/triggers.mjs";
import { makeFindPlanCredit } from "../src/triggers-file.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1606: the credit that comes with a plan: its settings, its cycle, its key's slot, an automation's mark, and the one answer.

const SLOT = "PI_PLAN_CREDIT_KEY_WORK";
const credit = (more = {}) => ({ usd: 20, renews: "monthly", nextBilling: "2027-01-10", key: SLOT, confirmsNoPaidCredits: true, ...more });
const gpt = (id, more = {}) => ({ id, provider: "openai", adapter: "openai-chatgpt", ownerHost: "h", ...more });
const file = (...connections) => ({ version: 2, connections, bindings: {} });
const day = (text) => Date.parse(`${text}T00:00:00Z`);
const span = (one, at) => { const { start, end } = creditCycle(one, at); return [start, end].map((ms) => new Date(ms).toISOString().slice(0, 10)); };

test("a credit in the connections file is whole or the file is refused, and only version 2 holds one", () => {
	assert.deepEqual(parseAuthConnections(file(gpt("a", { credit: credit() }))).connections[0].credit, { ...credit(), usedBy: "marked" });
	const refused = (row, code = "auth-policy-credit") => assert.throws(() => parseAuthConnections(file(row)), { code }, JSON.stringify(row.credit));
	for (const more of [{ usd: undefined }, { usd: 0 }, { usd: -1 }, { usd: "1e3" }, { renews: undefined }, { renews: "weekly" }, { nextBilling: undefined }, { nextBilling: "2027-02-30" }, { nextBilling: "soon" }, { key: undefined }, { key: "ANTHROPIC_API_KEY" }, { key: "PI_PLAN_CREDIT_KEY_" }, { usedBy: "all" }, { confirmsNoPaidCredits: undefined }, { confirmsNoPaidCredits: "true" }, { confirmsNoPaidCredits: false }, { note: "x" }]) refused(gpt("a", { credit: credit(more) }));
	for (const value of [null, [], "20", 20]) refused(gpt("a", { credit: value }));
	refused({ id: "g", provider: "google-ai-ultra", adapter: "google-ai-ultra", ownerHost: "h", client: "pi", acceptsGoogleUnpaidServicesTerms: true, credit: credit() });
	assert.throws(() => parseAuthConnections(file(gpt("a", { credit: credit() }), gpt("b", { credit: credit() }))), { code: "auth-policy-credit" }, "two logins never name one key");
	assert.throws(() => parseAuthConnections({ ...file(gpt("a", { credit: credit() })), version: 1 }), { code: "auth-policy-invalid" }, "a reader before version 2 refuses the field, and so does version 1 here");
});

test("the credit is outside the login's signature, so setting one changes no job's login", () => {
	assert.ok(UNSIGNED_CONNECTION_FIELDS.includes("credit"));
	assert.equal(authBindingSignature(gpt("a", { credit: credit() })), authBindingSignature(gpt("a")));
	assert.notEqual(authBindingSignature(gpt("a")), authBindingSignature(gpt("a", { ownerHost: "x" })));
});

test("a cycle starts on the day that was written, in UTC, never past the day before it in a shorter month, and is one month or one year long", () => {
	assert.deepEqual(span(credit(), day("2027-01-09")), ["2026-12-10", "2027-01-10"]);
	assert.deepEqual(span(credit(), day("2027-01-10") - 1), ["2026-12-10", "2027-01-10"], "the last millisecond is the old cycle's");
	assert.deepEqual(span(credit(), day("2027-01-10")), ["2027-01-10", "2027-02-10"]);
	const last = credit({ nextBilling: "2027-01-31" });
	assert.deepEqual(span(last, day("2027-02-15")), ["2027-01-31", "2027-02-28"]);
	assert.deepEqual(span(last, day("2027-03-01")), ["2027-02-28", "2027-03-31"]);
	assert.deepEqual(span(last, day("2027-04-30")), ["2027-04-30", "2027-05-31"]);
	assert.deepEqual(span(last, day("2028-02-29")), ["2028-02-29", "2028-03-31"], "a leap year's 29th");
	// A 28th, 29th or 30th may be the day before a 29th, 30th or 31st, which a shorter month has on its last day.
	assert.deepEqual(span(credit({ nextBilling: "2027-01-30" }), day("2027-02-28")), ["2027-02-27", "2027-03-30"]);
	assert.deepEqual(span(credit({ nextBilling: "2027-01-30" }), day("2027-04-29")), ["2027-04-29", "2027-05-30"]);
	assert.deepEqual(span(credit({ nextBilling: "2027-01-28" }), day("2028-02-28")), ["2028-02-28", "2028-03-28"], "nothing before it in a month that has the next day");
	// Never later than the provider's own: a day is the day as written, also where it is the last one of its month.
	assert.deepEqual(span(credit({ nextBilling: "2027-02-28" }), day("2027-03-29")), ["2027-03-28", "2027-04-28"]);
	assert.deepEqual(span(credit({ nextBilling: "2028-02-29" }), day("2028-03-30")), ["2028-03-29", "2028-04-29"]);
	assert.deepEqual(span(credit({ nextBilling: "2028-02-29" }), day("2027-03-10")), ["2027-02-28", "2027-03-29"]);
	assert.deepEqual(span(credit({ nextBilling: "2027-04-30" }), day("2027-05-30")), ["2027-05-30", "2027-06-30"]);
	assert.deepEqual(span(credit({ renews: "yearly", nextBilling: "2027-02-28" }), day("2028-02-28")), ["2028-02-28", "2029-02-28"], "no 29th in a leap year for a plan of the 28th");
	const yearly = credit({ renews: "yearly", nextBilling: "2028-02-29" });
	assert.deepEqual(span(yearly, day("2027-06-01")), ["2027-02-28", "2028-02-29"]);
	assert.deepEqual(span(yearly, day("2028-02-28")), ["2027-02-28", "2028-02-29"]);
	assert.deepEqual(span(yearly, day("2029-01-01")), ["2028-02-29", "2029-02-28"]);
	assert.deepEqual(span(credit({ renews: "yearly", nextBilling: "2027-12-10" }), day("2027-01-05")), ["2026-12-10", "2027-12-10"], "a day later in the year than now");
	// Every hour of four years is in exactly one cycle, and the cycles touch.
	for (const one of [last, credit({ nextBilling: "2027-04-29" }), yearly]) {
		let before = creditCycle(one, day("2027-01-01"));
		for (let at = day("2027-01-01"); at < day("2031-01-01"); at += 3_600_000) {
			const now = creditCycle(one, at);
			assert.ok(now.start <= at && at < now.end);
			if (now.start !== before.start) assert.equal(now.start, before.end);
			before = now;
		}
	}
});

test("the provider's cycle begins between our start and our `sure`, at any hour of any zone, for every day of a month, by the month and by the year", () => {
	// What the page shows is a date of the person's own clock; ahead of UTC the day before it is written. The dates are of months that have the day.
	const date = (ms) => new Date(ms).toISOString().slice(0, 10);
	const last = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	const HOUR = 3_600_000;
	let most = 0;
	for (const zone of [14, 9, 1, 0, -5, -8, -12]) for (const renews of ["monthly", "yearly"]) for (let billed = 1; billed <= 31; billed++) for (let month = 0; month < 12; month++) {
		if (billed > last(2028, month)) continue;
		const one = credit({ renews, nextBilling: date(Date.UTC(2028, month, billed - (zone > 0 ? 1 : 0))) });
		for (let index = 0; index < 36; index++) {
			const [year, of] = [2028 + Math.floor(index / 12), index % 12];
			if (renews === "yearly" && of !== month) continue;
			for (const hour of [0, 12, 23.9]) {
				const theirs = Date.UTC(year, of, Math.min(billed, last(year, of))) + (hour - zone) * HOUR;
				const ours = creditCycle(one, theirs);
				assert.ok(theirs < ours.sure, JSON.stringify({ zone, renews, billed, wrote: one.nextBilling, hour, theirs: new Date(theirs), sure: new Date(ours.sure) }));
				assert.ok(ours.sure < ours.end);
				if (one.nextBilling.endsWith("-15")) most = Math.max(most, ours.sure - ours.start);
			}
		}
	}
	assert.equal(most, CYCLE_EDGE_MS, "48 hours for a day in the middle of a month");
});

test("a slot is a login's own, never a provider's variable, and no job can name or be forwarded one", () => {
	assert.equal(creditKeyNameOf("claude-work"), "PI_PLAN_CREDIT_KEY_CLAUDE_WORK");
	for (const id of ["a", "Work.2", "x-_-y", "9", "a".repeat(120), "---"]) assert.ok(isCreditKeyName(creditKeyNameOf(id)), id);
	assert.equal(envKeyOrSlotOf(SLOT).secret, true);
	assert.equal(envKeyOrSlotOf(SLOT).restart, "live", "read at each use");
	assert.equal(envValueProblem(SLOT, "sk-x"), "key-unknown", "never as a plain setting, only sealed");
	assert.equal(envValueProblem(SLOT, "sk-x", { secret: true }), null);
	for (const name of [SLOT, "PI_PLAN_CREDIT_KEY_", "PI_PLAN_CREDIT_KEY_x"]) assert.equal(isReservedEnvName(name), true, name);
	assert.throws(() => forwardEnvList(SLOT), /PI_PLAN_CREDIT_KEY_WORK/);
});

test("the key is read from the deployment's own closed .env, when asked, and one another variable has is nobody's", () => {
	const dir = fs.realpathSync(tempDir("credit-key-"));
	const put = (text, mode = 0o600) => { fs.writeFileSync(join(dir, ".env"), text); fs.chmodSync(join(dir, ".env"), mode); };
	const keys = makeCreditKeys({ dir });
	assert.deepEqual(keys.read(SLOT), { state: "missing" }, "no file");
	put(`PI_PROVIDER=openai\n${SLOT}=sk-one\n`);
	assert.deepEqual(keys.read(SLOT), { state: "ok", value: "sk-one" });
	assert.deepEqual(keys.read("PI_PROVIDER"), { state: "missing" }, "no other variable is read by this door");
	put(`${SLOT}=sk-two\n`);
	assert.equal(keys.read(SLOT).value, "sk-two", "a new one needs no restart");
	for (const other of ["PI_PLAN_CREDIT_KEY_HOME", "ANTHROPIC_API_KEY"]) { put(`${SLOT}=sk-two\n${other}=sk-two\n`); assert.deepEqual(keys.read(SLOT), { state: "shared" }, other); }
	assert.deepEqual([keys.holds("PI_PLAN_CREDIT_KEY_NEW", "sk-two"), keys.holds("PI_PLAN_CREDIT_KEY_NEW", "sk-three")], [true, false]);
	for (const [text, mode] of [[`${SLOT}=sk-two\n`, 0o644], [`${SLOT}=\n`, 0o600], [`${SLOT}="a\nb"\n`, 0o600]]) { put(text, mode); assert.deepEqual(keys.read(SLOT), { state: "missing" }, JSON.stringify(text)); }
	assert.match(keyMark("a", "sk-one"), /^[a-f0-9]{16}$/);
	assert.notEqual(keyMark("a", "sk-one"), keyMark("a", "sk-two"));
});

const flow = (more = {}, on = { type: "label", any: ["pi"] }) => ({ on, run: { kind: "github", flow: "fix-issue", ...more } });
test("an automation's mark needs its own dollar limit, is refused beside its spellings, and is no part of its row's digest", () => {
	const load = (...triggers) => parseTriggers(JSON.stringify({ triggers }), "t.json");
	load(flow({ planCredit: true, maxCostUsd: 2 }), flow({ planCredit: false }));
	for (const run of [{ planCredit: true }, { planCredit: true, maxCostUsd: "none" }]) assert.throws(() => load(flow(run)), /needs run\.maxCostUsd/);
	for (const run of [{ planCredit: "true", maxCostUsd: 2 }, { plan_credit: true }, { usePlanCredit: true }, { PlanCredit: true }]) assert.throws(() => load(flow(run)), /planCredit/);
	assert.throws(() => load({ ...flow({ maxCostUsd: 2 }), on: { type: "label", any: ["pi"], planCredit: true } }), /planCredit/);
	assert.equal(loginsRowDigest(flow({ maxCostUsd: 2 })), loginsRowDigest(flow({ maxCostUsd: 2, planCredit: true })));
});

test("an automation's word is the live file's, on the job's own row: no doubt marks it, and a no holds its copies too", () => {
	const path = join(tempDir("credit-mark-"), "triggers.json");
	let tick = 1;
	const put = (...triggers) => { fs.writeFileSync(path, JSON.stringify({ triggers })); fs.utimesSync(path, tick, tick); tick += 1; };
	const says = makeFindPlanCredit({ triggersPath: path });
	const row = flow({ maxCostUsd: 2 });
	const [written] = parseTriggers(JSON.stringify({ triggers: [row] }), "t.json");
	const job = { kind: "github", repo: "o/r", flow: "fix-issue", loginsRow: loginsRowDigest(written), trigger: { type: "label", matched: { index: 0, type: "label" } } };
	const [other, copies] = [["purpose", "council", "taskDraft", "answerDraft", "mergeReview", "questionGrouping"], ["fork", "parentJobId", "chainDepth"]];
	assert.equal(says(job), null, "a machine with no file has no word of it");
	const on = flow({ maxCostUsd: 2, planCredit: true }), off = flow({ maxCostUsd: 2, planCredit: false });
	put(on);
	assert.equal(says(job), true);
	assert.equal(says({ ...job, loginsRow: undefined }), "unread", "an older receiver wrote no digest: its row may be gone, and this one a neighbour");
	for (const field of [...other, ...copies]) assert.equal(says({ ...job, [field]: "x" }), null, field);
	assert.equal(says({ ...job, trigger: undefined }), null, "a run no automation started");
	put(off);
	assert.equal(says(job), false, "issue #1751: turned off, it holds a job in line");
	for (const field of other) assert.equal(says({ ...job, [field]: "x" }), null, field);
	for (const field of copies) assert.equal(says({ ...job, [field]: "x" }), false, `${field}: what its run started is held to the no`);
	put(row);
	assert.equal(says(job), null, "the mark taken away");
	put(flow({ maxCostUsd: 9, planCredit: true }), row);
	assert.equal(says(job), null, "another row that moved into its place gives it nothing");
	put(flow({ maxCostUsd: 9, planCredit: true }));
	assert.equal(says(job), "unread", "issue #1751: its own row was changed or deleted, and may have said no");
	put(row, on);
	assert.equal(says(job), null, "two rows alike, one of them marked: nobody can say which is its own");
	put(row, on, off);
	assert.equal(says(job), false, "and one of them turned it off");
	put(on, on);
	assert.equal(says(job), true);
	fs.writeFileSync(path, "{");
	fs.utimesSync(path, 99, 99);
	assert.equal(says(job), "unread", "a broken file gives nothing, though the last one did, and may hold a no");
	assert.equal(says({ ...job, trigger: undefined }), null);
	// A schedule's job too: its row went, so nobody knows that it did not say no.
	const cron = flow({ repository: "o/r", task: "tidy", maxCostUsd: 2, planCredit: false }, { type: "cron", id: "nightly", pattern: "0 6 * * *" }), [scheduled] = parseTriggers(JSON.stringify({ version: 17, triggers: [cron] }), "t.json");
	const nightly = { kind: "github", repo: "o/r", flow: "fix-issue", loginsRow: loginsRowDigest(scheduled), trigger: { type: "cron", matched: { index: 0, type: "cron" } } };
	fs.writeFileSync(path, JSON.stringify({ version: 17, triggers: [cron] })); fs.utimesSync(path, 98, 98);
	assert.equal(says(nightly), false);
	put(row);
	assert.equal(says(nightly), "unread", "a schedule that was deleted");
});

test("what a refusal closes: what the provider names for certain until the next cycle, its key until another one, and the rest for a while", () => {
	const used = { kind: "quota-exhausted" };
	for (const [said, why] of [
		[{ failure: used, refusal: "balance-exhausted" }, "provider-closed"], [{ refusal: "balance-exhausted" }, "provider-closed"],
		[{ refused: true, refusal: "key-refused" }, "key-refused"], [{ refused: true, refusal: "access-refused" }, "refused-for-now"],
		[{ failure: used }, "refused-for-now"], [{ refused: true }, "refused-for-now"],
		[{ failure: { ...used, subscriptionCode: "rate_limit_exceeded" } }, null], [{ failure: { kind: "rate-limited", resetAt: 1 } }, null], [{ failure: { kind: "overloaded" } }, null], [{}, null],
	]) assert.equal(creditRefusalOf(said), why, JSON.stringify(said));
});

test("a job's own limit is the automation's, positive, and never the deployment's in its place", () => {
	assert.equal(ownCapMicros({ maxCostUsd: 2, maxCostMicros: 2_000_000 }), 2_000_000);
	assert.equal(ownCapMicros({ maxCostUsd: 5, maxCostMicros: 1_000_000 }), 1_000_000, "the lower one counts");
	for (const job of [{}, { maxCostMicros: 2_000_000 }, { maxCostUsd: "none", maxCostMicros: 2_000_000 }, { maxCostUsd: null, maxCostMicros: 5 }, { maxCostUsd: 2 }, { maxCostUsd: 2, maxCostMicros: 0 }, { maxCostUsd: "x", maxCostMicros: 5 }]) assert.equal(ownCapMicros(job), null, JSON.stringify(job));
	assert.deepEqual([0, "0", "0.00", 1.5, "3"].map(spentMicrosOf), [0, 0, 0, 1_500_000, 3_000_000]);
	assert.deepEqual([-1, "", "x", null, undefined, "1e2"].map(spentMicrosOf), [null, null, null, null, null, null]);
});

test("each reason a credit stays closed, in the order they are asked, and only what ends by itself has an end", () => {
	const END = 5_000;
	const ok = { job: { maxCostUsd: 2, maxCostMicros: 2_000_000 }, provider: "openai", routes: [{ provider: "openai" }], credit: creditOf(credit({ usedBy: "every" })), marked: null, key: "ok", view: { amount: 20_000_000, left: 2_000_000, closed: null, end: END } };
	const steps = [
		["other-provider", { routes: [{ provider: "openai" }, { provider: "anthropic" }] }],
		["not-for-this-work", { job: { ...ok.job, kind: "resident" } }],
		["none", { credit: null }],
		["turned-off", { marked: false }],
		["automation-unread", { marked: "unread" }],
		["not-marked", { credit: creditOf(credit()) }],
		["no-limit", { job: { maxCostMicros: 2_000_000 } }],
		["no-price", { priced: false }],
		["count-unknown", { view: null }],
		["key-missing", { key: "missing" }],
		["key-shared", { key: "shared" }],
		["key-refused", { view: { ...ok.view, closed: "key-refused" } }],
		["provider-closed", { view: { ...ok.view, closed: "provider-closed", opens: END } }, END],
		["refused-for-now", { view: { ...ok.view, closed: "refused-for-now", opens: 3_000 } }, 3_000],
		["renewal-pending", { view: { ...ok.view, left: 0, before: 2_000_000, sure: 4_000 } }, 4_000],
		["used-up", { view: { ...ok.view, left: 0 } }, END],
		["too-little-left", { view: { ...ok.view, left: 1_999_999 } }, END],
	];
	assert.deepEqual(creditVerdict(ok), { ok: true }, "exactly what is left is enough");
	assert.deepEqual(steps.map(([why]) => why), CREDIT_WHYS.filter((why) => why !== "held-to-plan"));
	for (const [why, change, until = null] of steps) {
		assert.deepEqual(creditVerdict({ ...ok, ...change }), { ok: false, why, until }, why);
		assert.equal(CREDIT_ENDS_ITSELF.includes(why), until !== null, why);
	}
	// The first of two reasons is the one said.
	for (let i = 0; i + 1 < steps.length; i++) for (const [why, later] of steps.slice(i + 1)) {
		if (["view", "job", "credit", "marked", "key"].some((part) => part in steps[i][1] && part in later)) continue;
		assert.equal(creditVerdict({ ...ok, ...later, ...steps[i][1] }).why, steps[i][0], `${steps[i][0]} before ${why}`);
	}
	const edge = (left, before) => creditVerdict({ ...ok, view: { ...ok.view, left, before, sure: 4_000 } });
	assert.deepEqual([edge(-1_000_000, 3_000_000).why, edge(0, 1_999_999).why, edge(1_000_000, 500_000).why, edge(2_000_000, 18_000_000).ok], ["renewal-pending", "used-up", "too-little-left", true], "only what the old cycle alone keeps closed waits for that moment");
	assert.deepEqual(creditVerdict({ ...ok, job: { maxCostUsd: 30, maxCostMicros: 30_000_000 } }), { ok: false, why: "too-little-left", until: null }, "a limit above the whole amount fits in no cycle");
	// What builds each of them is asked in its own test: a canary, a pool check, a draft, a dispatcher's decision and a resident, the chat being one.
	for (const field of ["canary", "packageCanary", "modelPoolCheck", "taskDraft", "fixDraft", "dispatcherDecision"]) assert.equal(neverOnCredit({ kind: "local", [field]: {} }), true, field);
	assert.equal(neverOnCredit({ kind: "local", canary: undefined, taskDraft: null }), false);
});
