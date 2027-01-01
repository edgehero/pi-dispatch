/**
 * What was paid, added up from run records and the live registry (issues #749, #807, #1008): the settled money of one
 * record, today's settled and held money beside the deployment's counter, and each day's. Spend, Home and the metrics
 * file (issue #1312) read their dollars from here, so a page and a dashboard cannot disagree.
 *
 * Pure: records, registry rows and counters come in, no file, no Valkey and no clock of its own. `pricing` is the
 * injected facade (pricing.mjs), since that module loads pi's rate tables and most callers must not.
 */
import { foldCosts, hasLedger, matchesGlob, meteredRunMicros, recordCreditMicros, recordInProject, recordNotionalMicros, recordNotionalProviders, refusedBeforeSpend } from "./cost-fold.mjs";
import { deploymentWindowsAt, meteredMicros, reservedInOf } from "./dollar-budget.mjs";
import { parseJobsMore, parseLiveJobs } from "./live-jobs.mjs";
import { planUsedAgent, readableRecords, recordedAgent, recordedLogins, sumPlanUsed } from "./run-history.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const safeAmount = (n) => Number.isSafeInteger(n) && n >= 0;
/** When a record's run counts: its end, or its start where no end is on record. */
export const recordInstant = (r) => Date.parse(r?.endedAt ?? r?.startedAt ?? "");
export const inProject = (records, project) => records.filter((r) => !project || recordInProject(r, project));

/** A live row can omit money because it predates the field, not because every job reserved zero. */
export function heldMoneyOf(hosts, { nowMs, project = null } = {}) {
	const day = Math.floor(nowMs / DAY_MS);
	let heldMicros = 0;
	let heldJobs = 0;
	const unknownHosts = [];
	for (const host of Array.isArray(hosts) ? hosts : []) {
		const parsed = parseLiveJobs(host.jobs);
		const more = parseJobsMore(host.jobsMore);
		let unknown = parsed.jobs === null || parsed.dropped > 0 || more === null || more > 0;
		const seen = new Set();
		for (const job of parsed.jobs ?? []) {
			if (project && job.p !== project) continue;
			if (seen.has(job.id)) continue;
			seen.add(job.id);
			if (!safeAmount(job.h) || !safeAmount(job.ha)) {
				unknown = true;
				continue;
			}
			if (Math.floor(job.ha / DAY_MS) !== day) continue;
			heldMicros += job.h;
			if (job.h > 0) heldJobs++;
		}
		if (unknown) unknownHosts.push(host.name);
	}
	return { heldMicros: safeAmount(heldMicros) ? heldMicros : null, heldJobs, unknownHosts };
}

/**
 * Enforcement settlement is not a history price: without a dollar reservation the worker writes unreserved/0 even
 * when a paid run reports money. Keep genuine settlements (including refunds and floors), otherwise use recorded
 * prices. Plans retain their recorded API equivalent; old zero-price plan rows need a declared counterfactual.
 *
 * Issue #1008: the calls a record says a subscription with no paid extra usage carried (`recordNotionalProviders`) billed
 * nothing, so their list price is no spend, whether a declared plan covers them or not (a plan prices the plan cards,
 * never a billed amount). It leaves the amount the worker's way (`recordNotionalMicros`: the cost less `costNotional`,
 * with or without a usage ledger, which is what the settlement charged), the ledger rows of those providers take no part
 * in the sum below, and it comes back as `notionalMicros`, present only when above 0, so a page can say it apart. A
 * settled amount is already billed only. A `costNotional` above the cost names nothing: billed in full, as the worker's
 * floor settles it.
 *
 * Issue #1606: a run the credit of a plan paid for billed nothing and used no plan, whatever its meter saw. What it took of the credit comes
 * back as `creditMicros`, present only when above 0.
 *
 * Issue #1843: a run with another agent than pi is on that agent's own plan. It was billed nothing, whether its meter said so or it died before it did.
 */
export function recordSpendOf(record, { subscriptions = [], pricing } = {}) {
	const credit = recordCreditMicros(record);
	if (credit !== null) return { micros: 0, ledgerMicros: 0, floor: false, estimated: false, unknown: false, ...(credit > 0 ? { creditMicros: credit } : {}) };
	if (recordedAgent(record?.agent) !== null) return { micros: 0, ledgerMicros: 0, floor: false, estimated: false, unknown: false };
	const dollars = record?.dollars;
	const usage = record?.usage;
	// The fold's ledger rule (`hasLedger`): a damaged row is skipped, and a ledger with none left is the whole-run cost.
	const rows = hasLedger(record) ? usage.models.filter((row) => row !== null && typeof row === "object" && !Array.isArray(row)) : null;
	const notional = recordNotionalProviders(record);
	const notionalSum = notional ? recordNotionalMicros(record).notionalMicros : 0;
	const notionalPart = notionalSum > 0 ? { notionalMicros: notionalSum } : {};
	const covered = (row) => subscriptions.find((sub) => !sub.hypothetical && sub.provider === row?.provider && sub.models?.some((glob) => matchesGlob(row?.model, glob)));
	if (safeAmount(dollars?.settledMicros) && dollars.basis !== "unreserved") return { micros: dollars.settledMicros, ledgerMicros: dollars.settledMicros, floor: dollars.basis === "floor", estimated: false, unknown: false, ...notionalPart };
	const ledgerMicros = dollars?.basis === "unreserved" ? 0 : null;
	if (refusedBeforeSpend(record)) return { micros: 0, ledgerMicros: ledgerMicros ?? 0, floor: false, estimated: false, unknown: false };
	const toMicros = meteredMicros;
	let estimated = record?.tokens?.metered !== true;
	let missing = false;
	let planUnknown = false;
	let repricedPlan = false;
	let knownRows = 0;
	let rowMicros = 0;
	for (const row of rows ?? []) {
		if (notional?.has(row?.provider)) continue;
		let cost = toMicros(row?.cost);
		const plan = covered(row);
		if (plan && cost === 0) {
			const priced = plan.counterfactualModel && pricing?.reprice?.({ input: row.input ?? 0, output: row.output ?? 0, cacheRead: row.cacheRead ?? 0, cacheWrite: row.cacheWrite ?? 0, cacheWrite1h: row.cacheWrite1h ?? 0 }, plan.counterfactualModel);
			cost = toMicros(priced?.usd);
			if (cost !== null) { estimated = true; repricedPlan = true; }
			else planUnknown = true;
		}
		if (cost === null) missing = true;
		else { knownRows++; rowMicros += cost; }
	}
	const recorded = toMicros(record?.tokens?.cost);
	const recordedMicros = recorded === null ? null : recorded - notionalSum;
	let micros = repricedPlan || planUnknown ? knownRows > 0 ? rowMicros : null : recordedMicros ?? (knownRows > 0 ? rowMicros : null);
	// Before ledgers, a plan's flat zero is no API baseline either. Its cache split cannot be reconstructed to reprice it.
	if (!rows && recorded === 0 && subscriptions.some((sub) => !sub.hypothetical && sub.provider === record?.provider && sub.models?.some((glob) => matchesGlob(record?.model, glob)))) { micros = null; missing = true; }
	if (micros === null || !safeAmount(micros)) return { micros: null, ledgerMicros, floor: true, estimated, unknown: true, ...notionalPart };
	const facade = pricing ?? { getPricedModel: () => null, isZeroRated: () => false, piAiVersion: () => null };
	const at = recordInstant(record);
	const cost = foldCosts({ records: [record], subscriptions: [], pricing: facade, nowMs: Number.isFinite(at) ? at : 0 }).provenance.total;
	return { micros, ledgerMicros, floor: cost.floor === true || missing || usage?.truncated > 0, estimated, unknown: missing, ...notionalPart };
}

/**
 * What one run was PAID for, apart from what plans carried (issue #1361): `{ paidMicros, floor, estimated, onPlan,
 * listMicros, listUnknown }`, and `creditMicros` for a run that the credit of a plan paid for (issue #1606), which was billed nothing and
 * is no plan's use, whatever plan is declared for its provider. A call on a declared plan, or on a subscription the record names (`recordNotionalProviders`),
 * was billed to nobody whatever price a rate table put on it, so its list price is `listMicros`, never part of `paidMicros`.
 * `recordSpendOf` keeps a plan's implied price in its amount, because the dollar caps count it; this is what was billed.
 *
 * `paidMicros` is null where the run's cost is not known (never 0), and 0 for a run a plan carried whole. `floor` says the
 * paid amount may be too low, `listUnknown` that a plan's calls had no price to list. `agentPlan` is there for a run with another agent (issue
 * #1843): its plan is its agent's own, and such use has no list price, which is another thing than one nobody knows.
 */
export function recordPaidOf(record, { subscriptions = [], pricing } = {}) {
	const amount = recordSpendOf(record, { subscriptions, pricing });
	const none = { onPlan: false, listMicros: 0, listUnknown: false };
	const credit = recordCreditMicros(record);
	if (credit !== null) return { paidMicros: 0, floor: false, estimated: false, ...none, creditMicros: credit };
	if (refusedBeforeSpend(record)) return { paidMicros: 0, floor: false, estimated: false, ...none };
	if (recordedAgent(record?.agent) !== null) return { paidMicros: 0, floor: false, estimated: false, ...none, onPlan: true, agentPlan: true };
	const owned = subscriptions.filter((sub) => !sub.hypothetical);
	const plan = (provider, model) => owned.find((sub) => sub.provider === provider && sub.models?.some((glob) => matchesGlob(model, glob)));
	const settled = safeAmount(record?.dollars?.settledMicros) && record.dollars.basis !== "unreserved" ? record.dollars.settledMicros : null;
	const list = (row, sub) => {
		const cost = meteredMicros(row.cost);
		if (cost !== 0 || !sub) return cost;
		const priced = sub.counterfactualModel ? pricing?.reprice?.({ input: row.input ?? 0, output: row.output ?? 0, cacheRead: row.cacheRead ?? 0, cacheWrite: row.cacheWrite ?? 0, cacheWrite1h: row.cacheWrite1h ?? 0 }, sub.counterfactualModel) : null;
		return meteredMicros(priced?.usd);
	};
	if (!hasLedger(record)) {
		const sub = plan(record?.provider, record?.model);
		if (!sub) return { paidMicros: amount.micros, floor: amount.floor, estimated: amount.estimated, onPlan: amount.notionalMicros > 0, listMicros: amount.notionalMicros ?? 0, listUnknown: false };
		// One whole-run cost on a plan: all of it the plan's. A flat zero cannot be priced again without its cache split.
		const cost = meteredMicros(record?.tokens?.cost);
		return { paidMicros: 0, floor: false, estimated: false, onPlan: true, listMicros: cost ?? 0, listUnknown: cost === null || cost === 0 };
	}
	const notional = recordNotionalProviders(record);
	const rows = record.usage.models.filter((row) => row !== null && typeof row === "object" && !Array.isArray(row));
	const covered = rows.map((row) => ({ row, sub: plan(row.provider, row.model), named: notional?.has(row.provider) ?? false }));
	const planRows = covered.filter((c) => c.sub && !c.named);
	const onPlan = planRows.length > 0 || covered.some((c) => c.named);
	const listed = planRows.map((c) => list(c.row, c.sub));
	const listMicros = listed.reduce((n, v) => n + (v ?? 0), 0) + (amount.notionalMicros ?? 0);
	const listUnknown = listed.some((v) => v === null);
	// Everything on a plan and nothing the run says was dropped: nothing was billed, whatever the run's own floor says.
	if (planRows.length > 0 && covered.every((c) => c.sub || c.named) && !(record.usage.truncated > 0)) return { paidMicros: 0, floor: false, estimated: false, onPlan, listMicros, listUnknown };
	if (planRows.length === 0) return { paidMicros: amount.micros, floor: amount.floor, estimated: amount.estimated, onPlan, listMicros, listUnknown };
	const inAmount = planRows.reduce((n, c) => n + (meteredMicros(c.row.cost) ?? 0), 0);
	const recorded = meteredMicros(record?.tokens?.cost);
	const whole = settled ?? (recorded === null ? null : recorded - (amount.notionalMicros ?? 0));
	return { paidMicros: whole === null ? null : Math.max(0, whole - inAmount), floor: amount.floor || whole === null, estimated: settled === null && record?.tokens?.metered !== true, onPlan, listMicros, listUnknown };
}

/**
 * Whose money a record's is, by model (issue #1312): `[{ model, micros }]`, adding up to exactly `micros`. The ledger's
 * billed rows first, each up to its own cost, then what is left to the model the run was started on: a settled amount is
 * rounded up over the whole run, and a floor is more than its rows. `of` says which rows: the billed ones, or with
 * `notional` those a subscription carried.
 */
export function moneyByModel(record, micros, { notional = false } = {}) {
	const named = recordNotionalProviders(record);
	const nameOf = (provider, model) => (typeof provider === "string" && provider !== "" && typeof model === "string" && model !== "" ? `${provider}/${model}` : null);
	const parts = new Map();
	let left = micros;
	const add = (model, n) => { if (n > 0) { parts.set(model, (parts.get(model) ?? 0) + n); left -= n; } };
	for (const row of hasLedger(record) ? record.usage.models : []) {
		if (row === null || typeof row !== "object" || (named?.has(row.provider) ?? false) !== notional) continue;
		add(nameOf(row.provider, row.model), Math.min(left, meteredMicros(row.cost) ?? 0));
	}
	add(nameOf(record?.provider, record?.model), left);
	return [...parts].map(([model, n]) => ({ model, micros: n }));
}

/**
 * What one run was paid for by model and by plan (issue #1361): `{ models: [{ key, paidMicros, listMicros }], plans: [{ key,
 * listMicros }] }`. The parts add up to exactly `recordPaidOf`'s paid amount and list price. A plan's key is its id in
 * subscriptions.json, or the provider of a subscription only the record names. A run of unknown cost has null paid parts.
 *
 * A run on the credit that comes with a plan (issue #1606) is no plan's: `credits` is then `[{ key, host, creditMicros }]`, its login by
 * id and the machine that keeps it, which is the one that ran it, and each model has its part of that amount as `creditMicros`.
 *
 * A run with another agent (issue #1843) is on that agent's plan, by the agent's name: `agentPlan` is on its model and on its plan, whose list price is none.
 *
 * `logins` is there where the record names the logins it ran on (issue #1605) and a plan carried a call of one's provider: `[{ provider, key,
 * host, listMicros }]`, that login's part of the list price. A run from before logins were recorded has none, and is on no login's row.
 */
export function paidPartsOf(record, { subscriptions = [], pricing } = {}) {
	const paid = recordPaidOf(record, { subscriptions, pricing });
	const named = recordNotionalProviders(record);
	const owned = subscriptions.filter((sub) => !sub.hypothetical);
	const nameOf = (provider, model) => (typeof provider === "string" && provider !== "" && typeof model === "string" && model !== "" ? `${provider}/${model}` : null);
	const own = { provider: record?.provider, model: record?.model, cost: record?.tokens?.cost };
	const credited = paid.creditMicros !== undefined, agent = paid.agentPlan ? record.agent : null;
	const rows = (hasLedger(record) ? record.usage.models.filter((row) => row !== null && typeof row === "object" && !Array.isArray(row)) : [own]).map((row) => {
		const sub = owned.find((s) => s.provider === row.provider && s.models?.some((glob) => matchesGlob(row.model, glob)));
		return { provider: row.provider, key: nameOf(row.provider, row.model), micros: meteredMicros(row.cost) ?? 0, plan: credited ? null : agent ?? sub?.id ?? (named?.has(row.provider) ? row.provider : null) };
	});
	const split = (total, among, keyOf, rest) => {
		const parts = new Map();
		let left = total;
		const add = (key, n) => { if (n > 0) { parts.set(key, (parts.get(key) ?? 0) + n); left -= n; } };
		for (const row of among) add(keyOf(row), Math.min(left, row.micros));
		add(rest, left);
		return parts;
	};
	const onPlan = rows.filter((row) => row.plan !== null);
	const ownKey = nameOf(own.provider, own.model);
	const paidBy = split(paid.paidMicros ?? 0, rows.filter((row) => row.plan === null), (row) => row.key, ownKey);
	const listBy = split(paid.listMicros, onPlan, (row) => row.key, onPlan[0]?.key ?? ownKey);
	const planBy = split(paid.listMicros, onPlan, (row) => row.plan, onPlan[0]?.plan ?? own.provider ?? null);
	const creditBy = split(paid.creditMicros ?? 0, rows, (row) => row.key, ownKey);
	const listOf = split(paid.listMicros, onPlan, (row) => row.provider, onPlan[0]?.provider ?? own.provider ?? null);
	const logins = (recordedLogins(record?.logins) ?? []).filter((at) => onPlan.some((row) => row.provider === at.provider));
	// A model that ran and cost nothing is still a row of it, and so is a plan whose calls had no price.
	const models = new Set([...rows.map((row) => row.key), ...paidBy.keys(), ...listBy.keys()]);
	const plans = new Set([...onPlan.map((row) => row.plan), ...planBy.keys()]);
	return {
		models: [...models].map((key) => ({ key, paidMicros: paid.paidMicros === null ? null : paidBy.get(key) ?? 0, listMicros: listBy.get(key) ?? 0, ...(credited ? { creditMicros: creditBy.get(key) ?? 0 } : {}), ...(agent === null ? {} : { agentPlan: true }) })),
		plans: [...plans].map((key) => ({ key, listMicros: planBy.get(key) ?? 0, ...(agent === null ? {} : { agentPlan: true }) })),
		...(logins.length === 0 ? {} : { logins: logins.map((at) => ({ provider: at.provider, key: at.id, host: typeof record.host === "string" ? record.host : null, listMicros: listOf.get(at.provider) ?? 0 })) }),
		...(credited ? { credits: [{ key: typeof record.planCredit.login === "string" ? record.planCredit.login : null, host: typeof record.host === "string" ? record.host : null, creditMicros: paid.creditMicros }] } : {}),
	};
}

/** What was paid, and what plans carried, over no run yet; `readable` false for records nobody could read. */
const paidNothing = (readable) => ({ paidMicros: readable ? 0 : null, paidFloor: !readable, paidEstimated: false, paidUnpriced: 0, planRuns: 0, planListMicros: 0, planListUnknown: 0 });
/** Add one run to it. A run whose cost is not known makes the sum a floor and is counted; it never adds a zero unsaid. */
function addPaid(sum, record, opts) {
	const paid = recordPaidOf(record, opts);
	if (paid.paidMicros === null) sum.paidUnpriced++;
	else sum.paidMicros += paid.paidMicros;
	sum.paidFloor ||= paid.floor || paid.paidMicros === null;
	// Of a known amount alone: a run nobody could price adds nothing, so it makes the sum too low, not estimated.
	sum.paidEstimated ||= paid.estimated && paid.paidMicros !== null;
	if (paid.onPlan) sum.planRuns++;
	// Issue #1843: how many of those have no list price, since another agent ran them; the key only once there is one.
	if (paid.agentPlan) sum.agentRuns = (sum.agentRuns ?? 0) + 1;
	sum.planListMicros += paid.listMicros;
	if (paid.listUnknown) sum.planListUnknown++;
	// Issue #1606: a third number beside the two, never in either; the keys only once a credit paid for a run.
	if (paid.creditMicros !== undefined) { sum.creditRuns = (sum.creditRuns ?? 0) + 1; sum.creditMicros = (sum.creditMicros ?? 0) + paid.creditMicros; }
}

/**
 * What some runs were paid for and what plans carried (issue #1361): `{ runs, paidMicros, paidFloor, paidEstimated,
 * paidUnpriced, planRuns, planListMicros, planListUnknown }`, with `creditRuns` and `creditMicros` where the credit of a plan paid for
 * one (issue #1606) and `agentRuns` where another agent than pi ran some of `planRuns` (issue #1843), the sums Spend, its views, `/api/spend` and the metrics file
 * read. `paidMicros` is null where runs are there and none of them has a known cost. A newer release's record is left out:
 * the caller says how many.
 */
export function paidOf(records, opts = {}) {
	const { records: own } = readableRecords(records);
	const sum = paidNothing(true);
	for (const record of own) addPaid(sum, record, opts);
	return { runs: own.length, ...finishPaid(sum, own.length) };
}
function finishPaid(sum, runs) {
	if ((runs > 0 && sum.paidUnpriced === runs) || !safeAmount(sum.paidMicros)) sum.paidMicros = null;
	if (!safeAmount(sum.planListMicros)) sum.planListMicros = null;
	if (sum.creditMicros !== undefined && !safeAmount(sum.creditMicros)) sum.creditMicros = null;
	return sum;
}

/**
 * What another agent than pi took of its own plan over some runs (issue #1843): `[{ agent, host, runs, unsaid, used }]`, for each agent on each machine, most runs first. `used` is `sumPlanUsed`'s, null
 * where no run says, and `unsaid` how many do not. One machine's sign-in may be another's too, so the rows are never one plan's sum.
 */
export function agentUseOf(records) {
	const rows = new Map();
	for (const record of readableRecords(records).records) {
		// A later try that pi did, or that was refused, still says what the earlier ones took.
		const agent = planUsedAgent(record) ?? (record === null || refusedBeforeSpend(record) ? null : recordedAgent(record.agent));
		if (agent === null) continue;
		const key = `${agent}\n${record.host}`, row = rows.get(key) ?? { agent, host: typeof record.host === "string" ? record.host : null, list: [] };
		row.list.push(record.planUsed);
		rows.set(key, row);
	}
	return [...rows.values()].map(({ agent, host, list }) => ({ agent, host, runs: list.length, unsaid: list.filter((used) => sumPlanUsed([used]) === null).length, used: sumPlanUsed(list) })).sort((a, b) => b.runs - a.runs || String(a.host).localeCompare(String(b.host)));
}

function spendAccumulator(readable) {
	return { ...paidNothing(readable), settledMicros: readable ? 0 : null, ledgerMicros: readable ? 0 : null, settledFloor: !readable, settledEstimated: false, unpriced: 0, known: 0, records: 0 };
}
function addRecordSpend(sum, record, opts) {
	const amount = recordSpendOf(record, opts);
	addPaid(sum, record, opts);
	sum.records++;
	// Issue #1008: the list price nobody was billed for, beside the amount and never in it; the key only once there is some.
	if (amount.notionalMicros > 0) sum.notionalMicros = (sum.notionalMicros ?? 0) + amount.notionalMicros;
	if (amount.micros === null) sum.unpriced++;
	else { sum.settledMicros += amount.micros; sum.known++; if (amount.unknown) sum.unpriced++; }
	sum.settledFloor ||= amount.floor;
	sum.settledEstimated ||= amount.estimated;
	if (amount.ledgerMicros === null) sum.ledgerMicros = null;
	else if (sum.ledgerMicros !== null) sum.ledgerMicros += amount.ledgerMicros;
}
function finishSpend(sum) {
	finishPaid(sum, sum.records);
	if (sum.records > 0 && sum.known === 0 || !safeAmount(sum.settledMicros)) sum.settledMicros = null;
	if (!safeAmount(sum.ledgerMicros)) sum.ledgerMicros = null;
	delete sum.known;
	delete sum.records;
	return sum;
}

/**
 * Whether a record's money is today's: `(record) => boolean`. `counted` is whether the deployment's own day counter is
 * configured and was read, and `valkeyTag` the Valkey it was read from; `spendSummaryOf` says why both matter.
 */
export function todaysRecord({ nowMs, counted, valkeyTag }) {
	const dayStart = Math.floor(nowMs / DAY_MS) * DAY_MS;
	const reserveDay = counted ? deploymentWindowsAt(nowMs).day.bucket : null;
	return (r) => {
		const at = recordInstant(r);
		if (!(at <= nowMs)) return false;
		// A null `valkeyTag` (no URL, or one that does not parse) matches no record: `reservedInOf` keeps only a real tag.
		const reserved = reserveDay === null ? null : reservedInOf(r?.dollars?.reservedIn);
		return reserved?.day !== undefined && reserved.valkey === valkeyTag ? reserved.day === reserveDay : at >= dayStart;
	};
}

/**
 * The named windows stay independent of the chart filter: today's counter is always today's counter.
 *
 * Which records are today's (issue #807). The deployment's day counter holds a run's money in the UTC day the run
 * RESERVED in, and a run can reserve before midnight and end after it. By its end time alone it is in today's records
 * while its money is in yesterday's counter, so the remainder drops by its amount and, below zero, the page says
 * "reconciliation mismatch" on a deployment where nothing is wrong. So where the remainder is judged against the
 * deployment's own day counter (the day's basis is the deployment's and its day counter is configured and read) and `valkeyTag`
 * names the Valkey that counter is read from (`valkeyEndpointTag`), a record whose `dollars.reservedIn` (`reservedInOf`)
 * names a day and that Valkey is today's exactly when that day is today's bucket (`deploymentWindowsAt`, the worker's
 * own key rule), whenever it ended. Every other record keeps the end-time rule (`recordInstant`): one written before
 * `reservedIn`; one with no day in it (its day counter held less than its settled amount, or no deployment day window
 * held it); one tagged with another Valkey, whose day is about another counter; a malformed one; and every record under
 * a project's own day window, which `reservedIn` never names. Without a counter, or with one that could not be read,
 * nothing is reconciled, and the records' "used today" and settled amount keep agreeing with the overview's settled today. Holds already count by the day they reserved in
 * (`heldMoneyOf`), so both sides of the remainder pick the day the same way. `recordInstant <= nowMs` still bounds every
 * record, as every fold here cuts. A tag that differs where the endpoint is the same (a worker that pinned `localhost`
 * to `127.0.0.1`) only leaves a record on the end-time rule, which is how the page counted before.
 */
export function spendSummaryOf({ records, hosts, budget, project = null, nowMs, jobCapMicros = null, subscriptions = [], pricing, valkeyTag = null }) {
	const rows = budget?.dollars?.windows ?? [];
	const scoped = project ? rows.filter((r) => r.ledger === "scope" && r.name === `project:${project}`) : [];
	const deployment = rows.filter((r) => r.ledger === "deployment");
	const window = (kind) => {
		const own = scoped.find((r) => r.window === kind);
		const row = own ?? deployment.find((r) => r.window === kind);
		return { usedMicros: row?.counterMicros ?? null, capMicros: row?.capMicros ?? null, basis: own ? `project:${project}` : "deployment", projectFallback: Boolean(project && !own) };
	};
	// A newer release's record carries no money this build can read (issue #761); `newerSkipped` counts it.
	const { records: all, newerSkipped } = readableRecords(records);
	const today = window("day");
	const counterConfigured = rows.some((r) => r.window === "day" && (r.ledger === "deployment" || r.ledger === "scope" && r.name === `project:${project}`));
	const isToday = todaysRecord({ nowMs, counted: today.basis === "deployment" && counterConfigured && today.usedMicros !== null, valkeyTag });
	const settled = spendAccumulator(Array.isArray(records));
	for (const r of all) if (isToday(r)) addRecordSpend(settled, r, { subscriptions, pricing });
	finishSpend(settled);
	const held = heldMoneyOf(hosts, { nowMs, project: scoped.some((r) => r.window === "day") ? project : null });
	const remainder = today.usedMicros !== null && held.heldMicros !== null && settled.ledgerMicros !== null ? today.usedMicros - settled.ledgerMicros - held.heldMicros : null;
	if (!counterConfigured) today.usedMicros = settled.settledMicros !== null && held.heldMicros !== null && safeAmount(settled.settledMicros + held.heldMicros) ? settled.settledMicros + held.heldMicros : null;
	// A run the credit of a plan paid for (issue #1606) is no paid run of $0: it is in no mean and no size of the paid ones.
	const micros = all.filter((r) => recordCreditMicros(r) === null && recordInstant(r) >= nowMs - DAY_MS && recordInstant(r) <= nowMs).map((r) => meteredRunMicros(r, { subscriptions, ...(pricing ? { pricing } : {}) })).filter((n) => n !== null);
	return {
		basis: scoped.length > 0 ? `project:${project}` : "deployment",
		projectFallback: Boolean(project && scoped.length === 0),
		week: window("week"),
		today: { ...today, ...settled, counterConfigured, counterAvailable: counterConfigured && today.usedMicros !== null, usedSource: counterConfigured ? today.usedMicros !== null ? "counter" : "unknown-counter" : "records", usedFloor: !counterConfigured && (settled.settledFloor || held.unknownHosts.length > 0), usedEstimated: !counterConfigured && settled.settledEstimated, ...held, unattributedMicros: remainder, reconciliationMismatch: remainder !== null && remainder < 0 },
		tokens: { used: budget?.tokens?.spent ?? null, cap: budget?.tokens?.cap ?? null },
		average: { costMicros: micros.length > 0 ? Number((micros.reduce((sum, n) => sum + BigInt(n), 0n) + BigInt(Math.floor(micros.length / 2))) / BigInt(micros.length)) : null, runs: micros.length, largestMicros: micros.length > 0 ? Math.max(...micros) : null },
		jobCapMicros,
		...(newerSkipped > 0 ? { newerSkipped } : {}),
	};
}

/** Daily settled charges and equal cost bins retain their own source, rather than borrowing fold-time plan prices. */
export function spendChartsOf({ records, sinceMs, nowMs, jobCapMicros, subscriptions = [], pricing, heldMicros = null }) {
	const days = new Map();
	const today = new Date(nowMs).toISOString().slice(0, 10);
	for (let at = Math.floor(sinceMs / DAY_MS) * DAY_MS; at <= nowMs; at += DAY_MS) {
		const date = new Date(at).toISOString().slice(0, 10);
		days.set(date, { date, ...spendAccumulator(Array.isArray(records)), heldMicros: date === today ? heldMicros : 0, today: date === today });
	}
	const costs = [];
	// A newer release's record carries no money this build can read (issue #761): skipped, as `spendSummaryOf` skips it.
	for (const r of readableRecords(records).records) {
		const at = recordInstant(r);
		if (!(at >= sinceMs && at <= nowMs)) continue;
		const day = days.get(new Date(at).toISOString().slice(0, 10));
		if (day) addRecordSpend(day, r, { subscriptions, pricing });
		const cost = recordCreditMicros(r) !== null ? null : meteredRunMicros(r, { subscriptions, ...(pricing ? { pricing } : {}) });
		if (cost !== null) costs.push(cost);
	}
	const histogram = safeAmount(jobCapMicros) && jobCapMicros > 0 ? Array.from({ length: 10 }, (_, i) => ({ fromMicros: i * jobCapMicros / 10, toMicros: (i + 1) * jobCapMicros / 10, runs: 0 })) : [];
	for (const cost of costs) if (histogram.length) histogram[Math.min(histogram.length - 1, Math.floor(cost * histogram.length / jobCapMicros))].runs++;
	for (const day of days.values()) finishSpend(day);
	return { daily: [...days.values()], histogram, largestRangeMicros: costs.length ? Math.max(...costs) : null, meteredRangeRuns: costs.length, overJobCapRuns: safeAmount(jobCapMicros) ? costs.filter((n) => n > jobCapMicros).length : null };
}
