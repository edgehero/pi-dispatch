/**
 * The deployment's metrics in the Prometheus text format (issue #1312, INT-METRICS-FILE): what `pi-dispatch metrics`
 * prints. PURE: what was read comes in, no file, no Valkey and no clock of its own.
 *
 * Every number is made by the function its console page uses (spend-money.mjs, capacity.mjs, zero-touch.mjs, outcomes.mjs),
 * so a dashboard and a page cannot disagree.
 *
 * MISSING EVIDENCE IS NO NUMBER. A window whose records are not whole has no line, and `pidispatch_evidence_complete`
 * says 0 for its source: never a 0 that reads as "none". One number is printed while it may be short, because it is a
 * ledger's own sum: `pidispatch_settled_usd` with a run whose cost is not known, and then `spend` is 0.
 *
 * LABELS ARE BOUNDED. Every value is a closed word, or a name the deployment's own files hold (a project id, a flow, a
 * host's name, a model, a login's id and never what a person called it), and past a metric's bound the rest are added into `other`. No repository, branch, number, title
 * or text is ever a label.
 */
import { computeCapacity, occupancyOf } from "./capacity.mjs";
import { recordsWholeFrom } from "./capacity-records.mjs";
import { deploymentWindowsAt } from "./dollar-budget.mjs";
import { LOGIN_ID_RE } from "./login-choice.mjs";
import { PROJECT_ID_RE } from "./project-id.mjs";
import { RECORD_REASON_RE } from "./record-reason.mjs";
import { readableRecords } from "./run-history.mjs";
import { moneyByModel, paidPartsOf, recordInstant, recordSpendOf, todaysRecord } from "./spend-money.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** The windows of the run counts, by their label. */
export const METRIC_RUN_WINDOWS = Object.freeze({ "24h": DAY_MS, "7d": 7 * DAY_MS });
/** The Zero touch and outcome windows printed, in days. */
export const METRIC_REPORT_DAYS = Object.freeze([7, 30]);
/** How many values of each label one metric names before the rest are `other`. */
export const METRIC_LABEL_LIMITS = Object.freeze({ flow: 32, project: 64, model: 16, reason: 20, host: 64, queue: 65, login: 64 });
export const METRIC_OTHER = "other";
/** A run of no project, or with no flow or model on record: a character no project id, flow or model starts with. */
export const METRIC_NONE = "~";
export const METRIC_QUEUE_STATES = Object.freeze(["waiting", "active", "delayed", "failed", "paused"]);
export const METRIC_SOURCES = Object.freeze(["history", "mirror", "touch", "spend", "capacity", "outcomes", "credit"]);

const LABEL_SHAPES = Object.freeze({
	flow: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, project: PROJECT_ID_RE, model: /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,159}$/,
	host: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, login: LOGIN_ID_RE, queue: /^[A-Za-z0-9][A-Za-z0-9._@-]{0,99}$/, outcome: /^[a-z][a-z-]{0,31}$/, reason: RECORD_REASON_RE,
});
/** A value as a label: itself where its shape allows, `~` for none on record, `other` for anything else. */
const labelOf = (kind, value) => (value === null || value === undefined || value === METRIC_NONE ? METRIC_NONE : typeof value === "string" && LABEL_SHAPES[kind].test(value) ? value : METRIC_OTHER);

/**
 * The names of one label a metric keeps, the `limit` heaviest over ALL its windows, so a flow is not named in one window
 * and `other` in the next. `pairs` is `[value, weight]`. Returns the name to print for a value.
 */
function bounded(kind, pairs, limit = METRIC_LABEL_LIMITS[kind]) {
	const weights = new Map();
	for (const [value, weight] of pairs) {
		const name = labelOf(kind, value);
		if (name !== METRIC_OTHER && name !== METRIC_NONE) weights.set(name, (weights.get(name) ?? 0) + weight);
	}
	const kept = new Set([...weights].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, limit).map(([name]) => name));
	return (value) => {
		const name = labelOf(kind, value);
		return name === METRIC_NONE || kept.has(name) ? name : METRIC_OTHER;
	};
}

/** Samples added up by their labels: two values that fold into one name are one line. */
function summed() {
	const lines = new Map();
	return {
		add(labels, n) {
			const key = JSON.stringify(labels);
			const at = lines.get(key);
			if (at) at.value += n;
			else lines.set(key, { labels, value: n });
		},
		samples: () => [...lines.values()],
	};
}
/** The nearest-rank percentile, capacity.mjs' own rule. */
const rank = (sorted, pct) => sorted[Math.max(0, Math.ceil((pct * sorted.length) / 100) - 1)];
const usd = (micros) => micros / 1_000_000;

/**
 * Everything the file says: `{ metrics: [{ name, help, samples: [{ labels, value }] }] }`, a metric with no sample left in
 * with none (its help is not printed). `facts`:
 *
 *   queues     [{ name, counts }]            every queue of the deployment, read whole
 *   hosts      the registry's rows           read whole
 *   read       `readCapacityRecords`' answer over the longest window
 *   localHost, valkeyTag                     this host's name, and the tag of the Valkey the day counter is in
 *   caps       { day, week, month } | null   micro-dollars; `capsUnread` where the settings hold a cap nobody can read
 *   dayCounterRead                           whether the day's cap is set and its counter was read (Spend's rule)
 *   subscriptions, pricing                   as Spend is given them
 *   credits    `{ rows: [{ login, host, amountMicros, spentMicros, setAsideMicros, leftMicros }], whole }` of the credit each login's
 *              plan includes (issue #1606), null amounts where its machine cannot say; null where it was not read, absent where nobody asked
 *   touch      [{ days, report }]            `readZeroTouch`; `outcomes` the same of `readOutcomes`
 */
export function metricsOf({ nowMs, queues = [], hosts = [], read, localHost = null, valkeyTag = null, caps = null, capsUnread = false, dayCounterRead = false, subscriptions = [], pricing, touch = [], outcomes = [], credits = undefined }) {
	const metrics = [];
	const metric = (name, help, samples) => metrics.push({ name: `pidispatch_${name}`, help, samples });
	const evidence = {};

	const queueSum = summed();
	const queueOf = bounded("queue", queues.map((q) => [q.name, 1]));
	for (const q of queues) for (const state of METRIC_QUEUE_STATES) queueSum.add({ queue: queueOf(q.name), state }, Number(q.counts?.[state]) || 0);
	metric("queue_jobs", "Jobs in each queue now, by state.", queueSum.samples());

	metric("hosts_online", "Machines whose worker published its row in the last 90 seconds.", [{ labels: {}, value: hosts.length }]);
	const ages = new Map();
	const hostOf = bounded("host", hosts.map((h) => [h.name, 1]));
	for (const h of hosts) if (Number.isFinite(h.staleMs)) ages.set(hostOf(h.name), Math.max(ages.get(hostOf(h.name)) ?? 0, h.staleMs));
	metric("host_beat_age_seconds", "How long ago each machine's worker published its row.", [...ages].map(([host, ms]) => ({ labels: { host }, value: ms / 1000 })));

	const { records } = readableRecords(read.records);
	const whole = recordsWholeFrom(read, { localHost, live: hosts.map((h) => h.name), nowMs });
	const wholeSince = (startMs) => !whole.partial && whole.fromMs <= startMs;
	const weekAgo = nowMs - METRIC_RUN_WINDOWS["7d"];
	const cover = read.coverage;
	const own = cover.local ?? read.localAbsent ?? null;
	evidence.history = own !== null && own.fromMs <= weekAgo && !(cover.skipped > 0) && !(cover.newerSkipped > 0);
	evidence.mirror = !read.mirrorState.startsWith("unreachable") && (!whole.others || (cover.mirror !== null && cover.mirror.fromMs <= weekAgo));

	const ended = records.filter((r) => { const at = Date.parse(r?.endedAt ?? ""); return at <= nowMs && at >= weekAgo; });
	const inWindow = Object.entries(METRIC_RUN_WINDOWS).filter(([, ms]) => wholeSince(nowMs - ms)).map(([window, ms]) => ({ window, runs: ended.filter((r) => Date.parse(r.endedAt) >= nowMs - ms) }));
	const flowOf = bounded("flow", ended.map((r) => [r.flow, 1]));
	const projectOf = bounded("project", ended.map((r) => [r.project, 1]));
	const reasonOf = bounded("reason", ended.map((r) => [r.reason, 1]));
	const counts = summed();
	const reasons = summed();
	const seconds = [];
	for (const { window, runs } of inWindow) {
		const times = new Map();
		for (const r of runs) {
			counts.add({ window, outcome: labelOf("outcome", r.outcome), project: projectOf(r.project), flow: flowOf(r.flow) }, 1);
			if (typeof r.reason === "string" && r.reason !== "") reasons.add({ window, reason: reasonOf(r.reason) }, 1);
			const took = Date.parse(r.endedAt) - Date.parse(r.startedAt ?? "");
			// A refusal before a slot ran nothing: its moment is no run time.
			if (took >= 0 && occupancyOf(r)?.occupied === true) times.set(flowOf(r.flow), [...(times.get(flowOf(r.flow)) ?? []), took]);
		}
		for (const [flow, list] of times) {
			list.sort((a, b) => a - b);
			for (const [quantile, pct] of [["0.5", 50], ["0.95", 95]]) seconds.push({ labels: { window, flow, quantile }, value: rank(list, pct) / 1000 });
		}
	}
	metric("runs", "Runs that ended in the window, by outcome, project and flow.", counts.samples());
	metric("runs_by_reason", "Runs that ended in the window with a reason on record, by reason.", reasons.samples());

	const waits = [];
	let capacityWhole = true;
	for (const [window, ms] of Object.entries(METRIC_RUN_WINDOWS)) {
		const report = computeCapacity({ records: read.records, live: hosts, windowStartMs: nowMs - ms, nowMs, bucketMs: HOUR_MS, coverage: cover });
		const w = report.fleet?.waits ?? null;
		if (!wholeSince(nowMs - ms) || w === null || report.coverage.unreadable > 0 || report.coverage.withoutHost > 0) { capacityWhole = false; continue; }
		if (w.n > 0) for (const [quantile, value] of [["0.5", w.p50Ms], ["0.95", w.p95Ms]]) waits.push({ labels: { window, quantile }, value: value / 1000 });
	}
	evidence.capacity = capacityWhole;
	// Issues #1605 and #1606: whose plan or whose credit each run was on, by the login's id and its machine.
	const loginRuns = inWindow.flatMap(({ window, runs }) => runs.flatMap((r) => {
		const parts = paidPartsOf(r, { subscriptions, pricing });
		return [...(parts.logins ?? []).map((at) => ({ window, payer: "plan", login: at.key, host: at.host })), ...(parts.credits ?? []).map((at) => ({ window, payer: "credit", login: at.key, host: at.host }))];
	}));
	const loginOf = bounded("login", loginRuns.map((r) => [r.login, 1]));
	const loginHostOf = bounded("host", loginRuns.map((r) => [r.host, 1]));
	const byLogin = summed();
	for (const r of loginRuns) byLogin.add({ window: r.window, payer: r.payer, login: loginOf(r.login), host: loginHostOf(r.host) }, 1);
	metric("login_runs", "Runs that ended in the window on a subscription login, by whether its plan or the credit it includes paid.", byLogin.samples());
	metric("queue_wait_seconds", "How long first attempts that started in the window waited for a slot.", waits);
	metric("run_seconds", "How long runs that ended in the window took, by flow.", seconds);

	const parked = [];
	const hours = [];
	const rates = summed();
	const touchWhole = [];
	const touchProjects = bounded("project", touch.flatMap(({ report }) => (report?.projects ?? []).map((p) => [p.project, p.runs])));
	for (const { days, report } of touch) {
		const window = `${days}d`;
		const good = report !== null && report?.state === "ready" && report.coverage.partial !== true && !(report.coverage.unknownRuns > 0);
		touchWhole.push(good && report.totals.waitingPartial !== true);
		if (!good) continue;
		if (report.totals.waitingPartial !== true) {
			parked.push({ labels: { window }, value: report.totals.pending });
			hours.push({ labels: { window }, value: report.totals.waitingHours });
		}
		const by = new Map();
		for (const p of report.projects) {
			const name = touchProjects(p.project);
			const at = by.get(name) ?? { runs: 0, touched: 0 };
			by.set(name, { runs: at.runs + p.runs, touched: at.touched + p.touched });
		}
		for (const [project, { runs, touched }] of by) if (runs > 0) rates.add({ window, project }, touched / runs);
	}
	evidence.touch = touch.length > 0 && touchWhole.every(Boolean);
	metric("parked_runs", "Runs waiting for a person now.", parked);
	metric("waiting_hours", "Hours runs waited for a person in the window.", hours);
	metric("touch_rate", "Share of the window's runs a person had to touch, 0 to 1; no line where no run ended.", rates.samples());

	const at = deploymentWindowsAt(nowMs);
	const isToday = todaysRecord({ nowMs, counted: dayCounterRead, valkeyTag });
	const money = [];
	const credited = [];
	let spendWhole = true;
	for (const window of ["day", "week", "month"]) {
		if (!wholeSince(at[window].startMs)) { spendWhole = false; continue; }
		// The day by Spend's own rule, which is by the counter's day where there is one; a week and a month by the run's end.
		const mine = records.filter((r) => (window === "day" ? isToday(r) : recordInstant(r) <= nowMs && recordInstant(r) >= at[window].startMs));
		for (const r of mine) {
			const amount = recordSpendOf(r, { subscriptions, pricing });
			if (amount.micros === null || amount.floor || amount.unknown) spendWhole = false;
			const project = r.project ?? null;
			for (const part of paidPartsOf(r, { subscriptions, pricing }).credits ?? []) credited.push({ window, login: part.key, host: part.host, micros: part.creditMicros });
			if (amount.micros !== null) for (const p of moneyByModel(r, amount.micros)) money.push({ kind: "settled", window, project, ...p });
			if (amount.notionalMicros > 0) for (const p of moneyByModel(r, amount.notionalMicros, { notional: true })) money.push({ kind: "notional", window, project, ...p });
		}
	}
	evidence.spend = spendWhole && !capsUnread;
	for (const [kind, name, help] of [["settled", "settled_usd", "Dollars settled in the UTC day, week and month so far, as the caps count them."], ["notional", "notional_usd", "List price of what subscriptions carried in the window; billed to nobody, and not in the settled sum."]]) {
		const rows = money.filter((m) => m.kind === kind);
		const project = bounded("project", rows.map((m) => [m.project, m.micros]));
		const model = bounded("model", rows.map((m) => [m.model, m.micros]));
		const sum = summed();
		for (const m of rows) sum.add({ window: m.window, project: project(m.project), model: model(m.model) }, m.micros);
		metric(name, help, sum.samples().map((s) => ({ ...s, value: usd(s.value) })));
	}
	// What a plan's included credit paid is billed to nobody and is no plan's use, so it is in neither line above.
	const creditSum = summed();
	const creditLogin = bounded("login", [...credited, ...(credits?.rows ?? [])].map((m) => [m.login, 1]));
	const creditHost = bounded("host", [...credited, ...(credits?.rows ?? [])].map((m) => [m.host, 1]));
	for (const m of credited) creditSum.add({ window: m.window, login: creditLogin(m.login), host: creditHost(m.host) }, m.micros);
	metric("credit_settled_usd", "Dollars runs took of the credit a plan includes, in the UTC day, week and month so far; in no other line.", creditSum.samples().map((s) => ({ ...s, value: usd(s.value) })));
	const held = summed();
	for (const row of credits?.rows ?? []) for (const [part, micros] of [["amount", row.amountMicros], ["spent", row.spentMicros], ["set-aside", row.setAsideMicros], ["left", row.leftMicros]]) if (Number.isSafeInteger(micros)) held.add({ login: creditLogin(row.login), host: creditHost(row.host), part }, micros);
	metric("credit_usd", "The credit each login's plan includes in its own cycle, by our own count: the amount, what was spent, set aside and left.", held.samples().map((s) => ({ ...s, value: usd(s.value) })));
	// Said only where there is a credit, or where nobody could say whether there is one.
	if (credits === null) evidence.credit = false;
	else if (credits !== undefined && (credits.rows.length > 0 || credited.length > 0 || !credits.whole)) evidence.credit = credits.whole && credits.rows.every((row) => row.leftMicros !== null) && spendWhole;
	metric("cap_usd", "The deployment's dollar cap of the window; no line where none is set.", ["day", "week", "month"].filter((w) => Number.isSafeInteger(caps?.[w])).map((window) => ({ labels: { window }, value: usd(caps[window]) })));

	const pulls = [];
	const cost = [];
	const creditEach = [];
	const outcomesWhole = [];
	for (const { days, report } of outcomes) {
		const window = `${days}d`;
		const reasonsShort = report?.state === "ready" ? report.totals.reasons.filter((r) => r !== "costs-unknown" && r !== "touches-unknown") : ["unread"];
		outcomesWhole.push(reasonsShort.length === 0 && report.totals.costUnknown === 0);
		if (reasonsShort.length > 0) continue;
		const t = report.totals;
		for (const [state, value] of [["merged", t.merged], ["closed", t.closedUnmerged], ["open", t.open]]) pulls.push({ labels: { window, state }, value });
		if (t.costUnknown === 0 && t.costPerMergedMicros !== null) {
			cost.push({ labels: { window, state: "merged" }, value: usd(t.costPerMergedMicros) });
			if (t.creditPerMergedMicros > 0) creditEach.push({ labels: { window, state: "merged" }, value: usd(t.creditPerMergedMicros) });
		}
	}
	evidence.outcomes = outcomes.length > 0 && outcomesWhole.every(Boolean);
	metric("pull_requests", "Pull requests that runs of the window worked on, by what became of them.", pulls);
	metric("cost_per_merged_pr_usd", "Dollars billed for every run on a merged pull request, divided by the merged ones. What a plan's included credit paid is not billed: credit_per_merged_pr_usd has it.", cost);
	metric("credit_per_merged_pr_usd", "Dollars that plans' included credits paid for runs on a merged pull request, divided by the merged ones, beside what was billed. There only where one paid any.", creditEach);

	metric("evidence_complete", "1 where every number from this source is whole, 0 where one is left out or may be short.", METRIC_SOURCES.filter((source) => evidence[source] !== undefined).map((source) => ({ labels: { source }, value: evidence[source] ? 1 : 0 })));
	return { metrics };
}

const escaped = (value) => String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
/** A number as Prometheus reads it; micro-dollars never print as `1e-7`. */
const numberText = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(6).replace(/0+$/, "").replace(/\.$/, ""));

/** The file's text: a `HELP`, a `TYPE` and its lines for every metric that has one. */
export function metricsText({ metrics }) {
	const lines = [];
	for (const { name, help, samples } of metrics) {
		if (samples.length === 0) continue;
		lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
		for (const { labels, value } of samples) {
			const names = Object.entries(labels).map(([k, v]) => `${k}="${escaped(v)}"`);
			lines.push(`${name}${names.length > 0 ? `{${names.join(",")}}` : ""} ${numberText(value)}`);
		}
	}
	return `${lines.join("\n")}\n`;
}
