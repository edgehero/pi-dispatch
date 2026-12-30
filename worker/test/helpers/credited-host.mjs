import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { createAuthStore } from "../../src/auth-store.mjs";
import { lock } from "./lock-on-file-time.mjs";
import { creditOf } from "../../src/plan-credit.mjs";
import { checkCreditRow, makeCreditCounter } from "../../src/plan-credit-counter.mjs";
import { makeCreditKeys } from "../../src/plan-credit-keys.mjs";
import { makePlanCredits } from "../../src/plan-credit-runtime.mjs";
import { overlayPriced } from "../../src/subscription-config.mjs";
import { normalizeSubscriptionQuotaError } from "../../src/subscription-quota.mjs";
import { loginsRowDigest } from "../../src/merge-policy.mjs";
import { parseTriggers } from "../../src/triggers.mjs";
import { makeFindPlanCredit } from "../../src/triggers-file.mjs";
import { done, entry, host } from "./login-host.mjs";
import { CHATGPT, CLAUDE, HOUR, NOW } from "./login-world.mjs";
import { tempDir } from "./temp-dir.mjs";

// Issue #1606: a host of login-host.mjs with a credit, its count on a real Valkey and in a real private folder.

export const M = 1_000_000;
export const SLOT = "PI_PLAN_CREDIT_KEY_A";
/** What an image says of a run that cost `usd` under `cap` dollars. */
export const ranFor = (usd, cap = 3, more = {}) => async () => ({ ...(await done()), turns: 2, tokens: { input: 10, output: 5, total: 15, cost: usd, metered: true, calls: 1, sessions: 1, unresolved: 0, unpriced: 0, unmeteredChildren: 0, costUnreported: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0, costCapMicros: cap * M }, usage: { models: [{ provider: "openai", model: "gpt-6.1-sol", calls: 1, input: 10, output: 5, cost: usd }] }, ...more });

/**
 * A host with one login whose plan is full, a credit on it and its key in the host's `.env`. `used` is told each login's id, for the test's own
 * clean-up. `at` is a host that is there already, `{ dir, id, key }`: another worker process of it, with the count and the key it finds.
 */
export async function credited({ valkey, used = [], at = null, provider = "openai", usd = 20, spent = 0, usedBy = "marked", run = { planCredit: true, maxCostUsd: 3 }, env = null, full = true, setUp = true, overlay = null, more = [], counter: wrap = (counter) => counter, ...rest } = {}) {
	const id = at?.id ?? `${provider === "openai" ? "chatgpt" : "claude"}-${randomUUID().slice(0, 8)}`;
	used.push(id);
	const key = at?.key ?? `made-up-key-${randomUUID()}`;
	const dir = at?.dir ?? fs.realpathSync(tempDir("credit-host-"));
	if (at === null) {
		fs.chmodSync(dir, 0o700);
		fs.writeFileSync(join(dir, ".env"), env ?? `${SLOT}=${key}\n`, { mode: 0o600 });
	}
	const credit = { usd, renews: "monthly", nextBilling: "2027-02-10", key: SLOT, usedBy, confirmsNoPaidCredits: true };
	const row = provider === "openai" ? { id, ...CHATGPT, credit } : { id, ...CLAUDE, root: "/opt/claude-a", digest: "a".repeat(64), credit };
	const logs = [];
	const store = createAuthStore({ dir: join(dir, "plan-credit"), lock, checkRow: checkCreditRow });
	let counter;
	const makeCredits = ({ auth, now }) => {
		counter = wrap(makeCreditCounter({ redis: valkey, store, host: "h", now }));
		return makePlanCredits({ creditOf: (login) => auth.creditOf(login), counter, keys: makeCreditKeys({ dir }), marked: async (job) => (await marked(job)), priced: overlayPriced(() => (typeof overlay === "function" ? overlay() : overlay)), log: (event, fields) => logs.push([event, fields]) });
	};
	const list = [entry({ provider, ...run })];
	let marked = () => false;
	const w = await host({ rows: [row, ...more], bindings: { [provider]: id }, triggers: list, credits: makeCredits, creditMarked: (job) => marked(job), ...rest });
	marked = makeFindPlanCredit({ triggersPath: w.triggersPath });
	if (full) { if (provider === "openai") await w.quota.record(await w.identity(provider, id), { ...normalizeSubscriptionQuotaError({ provider, code: "subscription_sharing_usage_limit_exceeded", status: 429, resetAt: NOW + 5 * HOUR }, { observedAt: NOW }) }); else w.used[id] = 100; }
	if (setUp && at === null) await counter.setUp(id, creditOf(credit), { spent: spent * M });
	const view = async () => { const seen = await counter.read(id, creditOf(w.policy.connections[0].credit)); return seen && { spent: seen.spent / M, reserved: seen.reserved / M, left: seen.left / M, closed: seen.closed }; };
	// As a receiver writes it: which row queued the job.
	const [written] = parseTriggers(JSON.stringify({ version: 24, triggers: list }), "triggers.json");
	const loginsRow = loginsRowDigest(written);
	const start = (options = {}) => w.pickup(provider, { ...options, data: { loginsRow, ...(run.maxCostUsd === undefined ? {} : { maxCostUsd: run.maxCostUsd }), ...options.data }, options: { ...options.options } });
	/** Another worker process of this host, as one that starts anew: the same count, nothing in its memory. */
	const restarted = () => makeCredits({ auth: w.auth, now: () => w.clock.at });
	return Object.assign(w, { id, key, loginsRow, restarted, dir, logs, counter: () => counter, view, start, credit, unmark: (to = null) => { marked = async () => to; } });
}
