/**
 * What can never take effect, proven from the deployment's files alone (issue #1325, `REQ-WHAT-APPLIES`): the notes
 * `pi-dispatch triggers check` prints and the console lists. Each is a proof with the code that decides, and what it cannot
 * prove it does not say: a wrong "never" sends a person to repair something that works.
 *
 *   - `earlier-rule`: an earlier rule, or several together, takes every event this one names. Proven over every label set by
 *     the filters' own predicate (`matchesRule`), per action and per review verdict, and on GitHub per label an event added
 *     (issue #1852);
 *   - `labels-contradict`: no set of labels satisfies the rule, since each way to match it needs a label it forbids;
 *   - `no-next-run`: a schedule whose pattern has no next run;
 *   - `job-cap-over-window`: its job cap is above a dollar window that applies, and every model a job can draw reserves
 *     that cap. Equal fits (`dollarWindowFits`), and a model on a plan reserves nothing;
 *   - `no-open-hour`: the undated pause windows of a scope cover every minute of the coming year together. One window can
 *     never (its end is not its start), so one only makes a job wait.
 *
 * WHAT IT DOES NOT SAY, on purpose. A one-shot that takes another's event takes it once. A label rule a roadmap's drive
 * starts (`run.roadmapDrive`) starts without its label. A review rule with no `reviewState` is judged as if a forge may send
 * a verdict this build does not know, so rules for the three known ones together prove nothing about it. A forge rule's
 * repository is the event's, so only the windows that apply everywhere are held against its cap. A model named by a role,
 * and a watch rule's cap, are left alone. Comment rules cannot hide each other (one per forge, `parseTriggersDocument`), and
 * schedules, watches and local commands are each started on their own. A rule that is switched off (issue #1359) starts nothing
 * because a person said so: the loader gives it no selector, so it takes no event from another and is no note.
 *
 * PURE: no file, no Valkey, no clock of its own. `worker/test/never-takes-effect.test.mjs` proves each reason both ways, and
 * receiver/test/never-earlier-rule.test.mjs compares the first two with what the four real filters do.
 */
import { effectiveJobOf } from "./effective-job.mjs";
import { dollarWindowCaps, dollarWindowFits } from "./dollar-budget.mjs";
import { matchesRule } from "./label-rule.mjs";
import { namedPoolOf, splitModelEntry } from "./model-ref.mjs";
import { modelPoolVersions } from "./model-pools.mjs";
import { formatMicros } from "./money.mjs";
import { pauseHoldOf, pauseHolds, pauseWindowApplies, parseScopeString } from "./pause-windows.mjs";
import { projectOf } from "./projects.mjs";
import { reserveVerdict } from "./reserve-estimate.mjs";
import { dollarCapsFor, modelDollarRows, projectDollarCapsFor } from "./scoped-limits.mjs";
import { PR_CLOSE_ACTIONS, REVIEW_ACTION, REVIEW_STATES } from "./triggers.mjs";

/** The closed reasons, in the order the notes are listed. */
export const NEVER_REASONS = Object.freeze(["earlier-rule", "labels-contradict", "no-next-run", "job-cap-over-window", "no-open-hour"]);

/** What each reason comes to: nothing starts it, its jobs start and none can run, or a place where no job may start. */
export const NEVER_KINDS = Object.freeze({ "earlier-rule": "never-starts", "labels-contradict": "never-starts", "no-next-run": "never-starts", "job-cap-over-window": "never-fits", "no-open-hour": "never-open" });

const MINUTE = 60_000;
const DAY = 86_400_000;
/** How far ahead the pause windows are followed: a year and a week, so every change of every zone's clock is in it. */
export const NEVER_OPEN_HORIZON_MS = 372 * DAY;
/** The most label sets one rule's proof looks at. Past it nothing is said. */
export const EARLIER_RULE_STEPS_MAX = 20_000;

// ── An earlier rule takes every event ────────────────────────────────────────────────────────────────────────────────

const predicateOf = (on) => ({ any: on.any ?? [], all: on.all ?? [], none: on.none ?? [] });

/**
 * The label test a rule's filter runs, as data. GitLab's merge request route reads a rule with no positive label by its
 * action alone (filter-gitlab.mjs `routeMergeRequest`), `none` unread, and Azure attaches no tag to a pull request.
 */
function labelTestOf({ on, run }) {
	const predicate = predicateOf(on);
	if (on.type === "pull_request" && (run.kind === "azure" || (run.kind === "gitlab" && predicate.any.length + predicate.all.length === 0))) return { any: [], all: [], none: [] };
	return predicate;
}

/** The smallest label sets that satisfy a test: every `all`, and each `any` in turn. Empty when it contradicts itself. */
function smallestSets({ any, all, none }) {
	const starts = any.length === 0 ? [[]] : any.map((label) => [label]);
	return starts.map((start) => new Set([...all, ...start])).filter((labels) => !none.some((label) => labels.has(label)));
}

/**
 * A label set `rule` matches and no rule of `earlier` does, or null when there is none. Complete: any such set holds one
 * of the rule's smallest ones, and while an earlier rule matches a smaller set, only a label it forbids can keep it off a
 * larger one, so each of those is tried. Nothing else can matter, so no label has to be listed. `spend` answers false when
 * the proof has looked at too many sets, and the answer is then undefined: nothing is known. `takers` collects the earlier
 * rules the proof met.
 *
 * `byAdded` (issue #1852): on GitHub only a label of a rule's own opens it, so the proof is made for each label of this rule
 * that an event may add, against the earlier rules that same label opens (`addedMayOpen`, receiver/src/predicate.mjs). A date
 * label opens every rule the item's labels fit, and a set that escapes them all escapes these fewer ones too.
 */
function escapeFrom(rule, earlier, { spend, takers, byAdded }) {
	const walk = (labels, rivals) => {
		if (!spend()) return undefined;
		const taker = rivals.find((other) => matchesRule(labels, other.test));
		if (taker === undefined) return labels;
		takers.add(taker.index);
		for (const label of taker.test.none) {
			if (rule.none.includes(label)) continue;
			const found = walk(new Set([...labels, label]), rivals);
			if (found !== null) return found;
		}
		return null;
	};
	const own = ({ any, all }) => [...any, ...all];
	for (const start of smallestSets(rule)) {
		const opens = byAdded ? own(rule).filter((label) => start.has(label)) : [null];
		for (const added of opens.length === 0 ? [undefined] : opens) {
			const found = walk(start, added === null ? earlier : earlier.filter(({ test }) => own(test).length === 0 || own(test).includes(added)));
			if (found !== null) return found;
		}
	}
	return null;
}

/** The single events a pull request rule names: each action, and each verdict of a submitted review (null: one this build does not know). */
function eventsOf({ on }) {
	return on.action.flatMap((action) => (action !== REVIEW_ACTION ? [{ action }] : (on.reviewState ?? [...REVIEW_STATES, null]).map((verdict) => ({ action, verdict }))));
}

const takesEvent = (on, { action, verdict }) => on.action.includes(action) && (verdict === undefined || on.reviewState === undefined || (verdict !== null && on.reviewState.includes(verdict)));

/** Which route of its forge's filter a rule is on, or null for one that no earlier rule can hide. */
function laneOf({ on, run }) {
	if (run?.kind === "local" || typeof run?.kind !== "string") return null;
	if (on.type === "label") return `${run.kind} label`;
	if (on.type === "issue") return `${run.kind} issue`;
	if (on.type === "pull_request") return `${run.kind} ${on.action.includes(PR_CLOSE_ACTIONS[run.kind]) ? "close" : "pull_request"}`;
	return null;
}

/** The earlier rules that together take every event `rule` names, by index, or null when they do not or it cannot be told. */
function takersOf(rule, earlier, stepsMax) {
	const { on } = rule.entry;
	// A close rule matches an action word and one number or any: one earlier rule takes it or none does.
	if (on.type === "issue" || rule.lane.endsWith(" close")) {
		const taker = earlier.find(({ entry }) => entry.on.number === undefined || entry.on.number === on.number);
		return taker === undefined ? null : [taker.index];
	}
	const events = on.type === "label" ? [null] : eventsOf(rule.entry);
	const takesAll = (others) => {
		let steps = 0;
		const takers = new Set();
		const spend = () => ++steps <= stepsMax;
		for (const event of events) {
			const rivals = event === null ? others : others.filter(({ entry }) => takesEvent(entry.on, event));
			if (escapeFrom(rule.test, rivals, { spend, takers, byAdded: rule.lane.startsWith("github ") && (event === null || event.action === "labeled") }) !== null) return null;
		}
		return [...takers].sort((a, b) => a - b);
	};
	// One rule that does it alone is the clearer thing to say.
	for (const one of earlier) if (takesAll([one]) !== null) return [one.index];
	return takesAll(earlier);
}

function ruleNotes(triggers, stepsMax) {
	const notes = [];
	const lanes = new Map();
	for (const [index, entry] of triggers.entries()) {
		const { on, run } = entry;
		const labelled = on?.type === "label" || (on?.type === "pull_request" && on.action?.length > 0);
		// A command a forge event starts is matched by the same filters, beside the rules: nothing hides it, and labels that
		// contradict each other stop it all the same.
		const test = labelled ? labelTestOf({ on, run: { kind: run.kind === "local" ? on.forge : run.kind } }) : null;
		if (test !== null && smallestSets(test).length === 0) {
			notes.push({ reason: "labels-contradict", index, labels: [...new Set(test.none.filter((label) => test.all.includes(label) || test.any.includes(label)))] });
			continue;
		}
		const lane = laneOf(entry);
		if (lane === null) continue;
		const rule = { index, entry, lane, test };
		const earlier = lanes.get(lane) ?? [];
		// The drive starts a roadmap's issue by this very rule, with no label event.
		const by = earlier.length === 0 || run.roadmapDrive !== undefined ? null : takersOf(rule, earlier, stepsMax);
		// The one label a person knows the rule by, where it asks for just one.
		const asked = on.type === "label" ? [...test.any, ...test.all] : [];
		if (by !== null) notes.push({ reason: "earlier-rule", index, by, ...(asked.length === 1 ? { label: asked[0] } : {}) });
		// A one-shot is spent by the first event it takes, and the next one is the later rule's.
		if (on.once !== true) lanes.set(lane, [...earlier, rule]);
	}
	return notes;
}

// ── A job cap no window can hold ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Where a trigger's jobs run, as job data (`kind` and `repo` or `folder`): the part of a job its limits and its pause
 * windows are found by. Null where only the event says it: a forge rule names no repository, and an Azure one names the
 * repository and not its project.
 */
export function automationScope({ on, run } = {}) {
	if (run?.kind === "local") return typeof run.folder === "string" ? { kind: "local", folder: run.folder } : null;
	if ((on?.type === "cron" || on?.type === "after_merge") && typeof run?.repository === "string") return { kind: run.kind, repo: run.repository };
	return null;
}

/**
 * The jobs a trigger can make, one per model it may run on, each as the worker's reserve step sees it (`effectiveJobOf`,
 * then the pool's and the list's own candidate): its model, the models it may call and its cap. Null when a role names the
 * model, which the files alone do not settle, or when a cap is written in a word this build does not know, or when no shared pool has
 * the name it draws from. A shared pool's (issue #1683) are the models of every version its jobs can meet, in `projects`.
 */
export function possibleJobsOf(entry, { settings = {}, allowedModels = null, modelPools = {}, projects = [] } = {}) {
	const { run } = entry;
	const named = namedPoolOf(run.modelSelection);
	if (named !== null) {
		const scope = automationScope(entry);
		const versions = modelPoolVersions(modelPools, named, scope === null ? [null, ...projects.map((row) => row.id)] : [projectOf(scope, projects)]);
		if (versions.length === 0) return null;
		return possibleJobsOf({ ...entry, run: { ...run, modelSelection: { strategy: "random", candidates: [...new Set(versions.flatMap(({ pool }) => pool.candidates))] } } }, { settings, allowedModels });
	}
	let told = true;
	const job = effectiveJobOf({ provider: run.provider, model: run.model, models: run.models, maxCostUsd: run.maxCostUsd, auxiliaryModels: run.auxiliaryModels, ...(run.modelSelection !== undefined ? { modelSelection: run.modelSelection } : {}) }, settings, allowedModels, () => { told = false; });
	if (!told) return null;
	if (run.modelSelection === undefined && (typeof job.model !== "string" || job.model.startsWith("role:"))) return null;
	const refs = run.modelSelection?.candidates ?? (run.fallbackModels?.length > 0 ? [`${job.provider}/${job.model}`, ...run.fallbackModels] : null);
	if (refs === null) return [job];
	const jobs = refs.map((ref) => ({ ref, split: splitModelEntry(ref) }));
	if (jobs.some(({ split }) => split === null)) return null;
	return jobs.map(({ ref, split }) => ({ ...job, provider: split.provider, model: split.model, models: [...new Set([ref, ...(run.auxiliaryModels ?? [])])] }));
}

/** The dollar windows below `amount` among `ledgers`, `{ ledger, name, window, capMicros }` each, day before week before month. */
const tooSmall = (ledgers, amount) => ledgers.flatMap(({ ledger, name, caps }) => ["day", "week", "month"].flatMap((window) => {
	const capMicros = caps?.[window] ?? null;
	return capMicros === null || dollarWindowFits(amount, capMicros) ? [] : [{ ledger, name, window, capMicros }];
}));

function capNote(entry, index, { settings, allowedModels, modelPools, limits, projects, planProviders, modelEndpoints, builtinModel }) {
	// Issue #1581: where the checks on main are the proof, nothing runs and nothing is paid.
	if (entry.run?.main?.proof === "checks") return null;
	const jobs = possibleJobsOf(entry, { settings, allowedModels, modelPools, projects });
	if (jobs === null) return null;
	const scope = automationScope(entry);
	const project = scope === null ? null : projectOf(scope, projects);
	const own = scope === null ? null : dollarCapsFor(scope, limits);
	const shared = [
		{ ledger: "deployment", name: null, caps: dollarWindowCaps(settings) },
		...(own === null ? [] : [{ ledger: "scope", name: own.scope, caps: own.caps }]),
		...(project === null ? [] : [{ ledger: "project", name: project, caps: projectDollarCapsFor(limits, project)?.caps ?? null }]),
	];
	const found = jobs.map((job) => {
		if (!Number.isSafeInteger(job.maxCostMicros) || reserveVerdict(job, { notional: planProviders, modelEndpoints, builtinModel }).reserve !== "cap") return [];
		// A plan's calls leave the model windows too, and a provider that may be on one is never held against its own.
		const models = modelDollarRows(limits, job.models ?? null).filter((row) => !planProviders.has(row.ref.split("/")[0]));
		return tooSmall([...shared, ...models.map((row) => ({ ledger: "model", name: row.ref, caps: row.caps }))], job.maxCostMicros);
	});
	if (found.some((windows) => windows.length === 0)) return null;
	return { reason: "job-cap-over-window", index, capMicros: jobs[0].maxCostMicros, window: found[0][0], ...(entry.on.type === "cron" ? { pattern: entry.on.pattern } : {}) };
}

// ── No open hour ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The windows over `job`'s scope that name no date, so each comes back every week. */
const undatedOver = (windows, job) => (Array.isArray(windows) ? windows : []).filter((w) => w.dateFrom === undefined && w.dateTo === undefined && pauseWindowApplies(w, job));

/**
 * Whether `windows` leave a job of `job`'s scope no open minute in the coming year, as the pickup asks it: held until the
 * last window that covers now ends, then asked again there. Each hold is one window's own stretch, so every minute in it is
 * covered, on the night a clock changes too (`windowEndAt`, issue #1587).
 *
 * Read in minutes, as the windows are written. Where one window ends the minute the next begins, the pickup lets a job
 * through in that last second (`pauseHolds`), which this does not count as open.
 */
export function neverOpens(windows, job, now, formatters = new Map()) {
	const undated = undatedOver(windows, job);
	if (undated.length < 2) return false;
	const start = Math.floor(now / MINUTE) * MINUTE;
	const holdAt = (at) => {
		const held = pauseHoldOf(undated, job, at, formatters);
		return pauseHolds(held, at) ? held.until : null;
	};
	for (let at = start; at < start + NEVER_OPEN_HORIZON_MS; ) {
		const until = holdAt(at);
		// A hold always ends later than it was asked; one that did not would be followed for ever.
		if (until === null || until <= at) return false;
		at = until;
	}
	return true;
}

/** A window's scope as the job it pauses, or null for one that is no scope of a job. */
function scopeJobOf(scope) {
	try {
		const { type, kind, repo } = parseScopeString(scope);
		return type === "local" ? { kind: "local", folder: scope } : type === "qualified" ? { kind, repo } : { repo: scope };
	} catch {
		return null;
	}
}

function pauseNotes(triggers, windows, now) {
	const formatters = new Map();
	const note = (scope, job, rules) => ({ reason: "no-open-hour", scope, windows: undatedOver(windows, job).length, rules });
	// Any repository will do: only the windows over everything are over one that no window names.
	const anywhere = { repo: "*" };
	if (neverOpens(windows, anywhere, now, formatters)) return [note("*", anywhere, triggers.flatMap((entry, index) => (typeof entry.run?.kind === "string" ? [index] : [])))];
	return [...new Set(windows.map((w) => w.scope))].flatMap((scope) => {
		const job = scope === "*" ? null : scopeJobOf(scope);
		if (job === null || !neverOpens(windows, job, now, formatters)) return [];
		const runsThere = (entry) => {
			const own = automationScope(entry);
			return own !== null && pauseWindowApplies({ scope }, own);
		};
		return [note(scope, job, triggers.flatMap((entry, index) => (runsThere(entry) ? [index] : [])))];
	});
}

// ── All of them ──────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * `{ notes, untold }`. `notes`: `[{ reason, ... }]` in `NEVER_REASONS` order, then by row: `index` with `by`, the earlier
 * rules (and `label`, where the rule asks for just one), or with the `labels` that contradict each other, `capMicros` and `window` for a cap, and for a scope with no open hour `scope`, how many
 * `windows` close it and the `rules` known to run there. `untold`: the reasons that could not be judged, `[{ reason, file }]`,
 * each by the file that did not load, so silence is never read as a clean bill.
 *
 * `triggers` are the loader's (`parseTriggersDocument`): a spent one-shot is its sentinel and takes nothing. `windows`,
 * `limits` and `projects` are the parsed files, null for one that did not load. `settings` are the deployment's effective
 * ones (the dollar keys, `provider`, `model`), null when they do not load; `allowedModels` the deployment's list, `modelPools` the
 * file's shared pools.
 * `planProviders` is every provider a job's calls MAY run on a plan for: a caller that cannot tell passes them all, and a cap
 * that only a plan would spare is then never called too large. `modelEndpoints` null means no local model server, whose
 * free models reserve nothing; one that could not be read is `modelEndpointsUnread`.
 * `nextRunOf(pattern)` is the scheduler's own answer, a number or nothing.
 */
export function neverTakesEffect({ triggers = [], windows = [], limits = [], projects = [], settings = null, allowedModels = null, modelPools = {}, planProviders = new Set(), modelEndpoints = null, modelEndpointsUnread = false, builtinModel = () => null, nextRunOf = null, now, stepsMax = EARLIER_RULE_STEPS_MAX } = {}) {
	if (!Number.isSafeInteger(now)) throw new TypeError("neverTakesEffect needs the caller's clock");
	const notes = ruleNotes(triggers, stepsMax);
	const untold = [];
	if (nextRunOf !== null) {
		for (const [index, { on }] of triggers.entries()) {
			if (on?.type !== "cron") continue;
			try {
				if (typeof nextRunOf(on.pattern) !== "number") notes.push({ reason: "no-next-run", index });
			} catch {
				// A pattern the scheduler refuses stops the worker's start, which says so itself.
			}
		}
	}
	const unread = settings === null ? "settings" : limits === null ? "scoped-limits" : projects === null ? "projects" : modelEndpointsUnread ? "model-endpoints" : null;
	if (unread !== null) untold.push({ reason: "job-cap-over-window", file: unread });
	else {
		for (const [index, entry] of triggers.entries()) {
			if (entry.on?.type === "watch" || typeof entry.run?.kind !== "string") continue;
			try {
				const note = capNote(entry, index, { settings, allowedModels, modelPools, limits, projects, planProviders, modelEndpoints, builtinModel });
				if (note !== null) notes.push(note);
			} catch {
				if (!untold.some((u) => u.reason === "job-cap-over-window")) untold.push({ reason: "job-cap-over-window", file: "settings" });
			}
		}
	}
	if (windows === null) untold.push({ reason: "no-open-hour", file: "pause-windows" });
	else notes.push(...pauseNotes(triggers, windows, now));
	const order = (note) => NEVER_REASONS.indexOf(note.reason);
	return { notes: notes.sort((a, b) => order(a) - order(b) || (a.index ?? 0) - (b.index ?? 0)), untold };
}

const listed = (words) => (words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const upper = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** How often a rule that never fits is refused: every night or every day for a schedule of one run a day, else every time. */
function everyTime(pattern) {
	const daily = /^(?:0 )?\d{1,2} (\d{1,2}) \* \* \*$/.exec(pattern ?? "");
	if (daily === null) return "every time";
	return Number(daily[1]) >= 20 || Number(daily[1]) <= 6 ? "every night" : "every day";
}

/**
 * A note in plain words, `{ title, sentence }`, as the cards that draw it have them (WorkAutomations, WorkEventCheck).
 * `ruleOf(index)` is how the reader's page calls a rule ("rule 2", or "rule 2, Fix frontend issues"), and `placeOf(scope)` a
 * repository or a folder, so a caller that may not show one says what kind of place it is. A label is the file's own word,
 * left out where `showLabels` is false.
 */
export function neverWords(note, { ruleOf = (index) => `rule ${index + 1}`, titleOf = (index) => upper(ruleOf(index)), placeOf = (scope) => scope, showLabels = true } = {}) {
	if (note.reason === "earlier-rule") {
		const many = note.by.length > 1;
		const what = note.label !== undefined && showLabels ? `issue labelled ${note.label}` : "event it names";
		return { title: "An earlier rule always takes it", sentence: `${upper(ruleOf(note.index))} never starts: ${listed(note.by.map(ruleOf))}${many ? " are earlier and together take" : `${ruleOf(note.by[0]).includes(",") ? "," : ""} is earlier and takes`} every ${what}.` };
	}
	if (note.reason === "labels-contradict") {
		const many = showLabels && note.labels.length > 1;
		return { title: "Its labels rule each other out", sentence: `${upper(ruleOf(note.index))} never starts: it asks for ${showLabels ? `the label${many ? "s" : ""} ${listed(note.labels)}` : "a label"} and refuses ${many ? "them" : "it"} too.` };
	}
	if (note.reason === "no-next-run") return { title: "Its schedule never comes", sentence: `${upper(ruleOf(note.index))} never starts: its schedule has no next run.` };
	if (note.reason === "job-cap-over-window") {
		const { ledger, name, window, capMicros } = note.window;
		const whose = ledger === "deployment" ? "this deployment" : ledger === "scope" ? placeOf(name) : name;
		return { title: `${titleOf(note.index)} is refused ${everyTime(note.pattern)}`, sentence: `Its job cap, $${formatMicros(note.capMicros)}, is above ${whose}'s ${window} cap, $${formatMicros(capMicros)}.` };
	}
	// A repository keeps its own spelling; words a caller put for a folder's path begin the sentence.
	const place = placeOf(note.scope);
	return { title: "No open hour in the week", sentence: `${note.scope === "*" ? "Nothing starts anywhere: the" : `${place === note.scope ? place : upper(place)} starts nothing: its`} ${note.windows} pause windows together cover the whole week. One window only makes a task wait until it ends.` };
}
