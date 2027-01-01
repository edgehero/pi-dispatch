import { effectiveJobOf } from "./effective-job.mjs";
import { auxiliaryModelsProblem, modelListProblem, splitModelEntry } from "./model-ref.mjs";
import { effectiveCostCapMicros } from "./money.mjs";
import { isProjectId } from "./project-id.mjs";

export const MODEL_ROLE_RE = /^[a-z][a-z0-9_-]{0,31}$/;
/**
 * The billing classes a held candidate is in (role-holds.mjs judges which): a job's roles take candidates of one paid
 * class, beside `free` ones. Here, beside the role rule, so the run record's `roleChoice` (issue #1233) checks it with no
 * more imports than it has.
 */
export const ROLE_CLASSES = Object.freeze(["subscription", "api", "free"]);
/** Issue #1233: the most roles one job's choice names, chosen and left out together: 16 in a project's scope and 16 in default's. */
export const ROLE_CHOICE_ROLES_MAX = 32;
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const scopeOf = (roles, id) => object(roles) && typeof id === "string" && Object.hasOwn(roles, id) ? roles[id] : {};
const failure = (reason, message) => Object.assign(new Error(message), { piDispatchConfig: true, modelSelectionReason: reason });

/** A misspelt policy block must refuse rather than silently removing the reviewed ceiling. */
export function isModelRolesField(key) {
	const text = String(key);
	const normalized = text.normalize("NFKC").replace(/[^a-z]/gi, "").toLowerCase();
	if (["modelroles", "modelrole"].includes(normalized)) return true;
	if (/^[\x20-\x7E]*$/.test(text) || normalized.length < 4) return false;
	let cursor = 0;
	for (const letter of "modelroles") if (normalized[cursor] === letter) cursor++;
	return cursor === normalized.length;
}

/** The most candidates one role may list (issue #1193). */
export const ROLE_CANDIDATES_MAX = 8;

/**
 * Reviewed policy, never job data. Bounded maps keep the effective allowlist a policy rather than a catalog. A role is a
 * `provider/model`, `{ model, fallbackModels }`, or since issue #1193 `{ candidates: [...] }`: up to 8 models in the
 * order the operator prefers them, of which each host takes the first it holds (`resolveRoleCandidates`), so a role says
 * what it is for and whatever the person has fills it (a subscription, OpenRouter, another key, a local model).
 */
export function validateModelRoles(value) {
	if (value === undefined) return {};
	const bad = () => { throw failure("model-roles-invalid", "modelRoles must map default/project ids to at most 16 roles, each a provider/model, {model, fallbackModels} or {candidates}"); };
	if (!object(value) || Object.keys(value).length > 128) bad();
	const out = {};
	for (const [project, roles] of Object.entries(value)) {
		if (!isProjectId(project) || !object(roles) || Object.keys(roles).length > 16) bad();
		const row = {};
		for (const [role, entry] of Object.entries(roles)) {
			if (!MODEL_ROLE_RE.test(role) || ["inherit", "constructor", "prototype"].includes(role)) bad();
			if (object(entry) && Object.hasOwn(entry, "candidates")) {
				// Issue #1193: an ordered list, exclusive with `model` and `fallbackModels`, each a model (never a role), no repeat.
				if (Object.keys(entry).some((k) => k !== "candidates")) bad();
				const list = entry.candidates;
				if (!Array.isArray(list) || list.length === 0 || list.length > ROLE_CANDIDATES_MAX) bad();
				const seen = new Set();
				for (const ref of list) {
					if (typeof ref !== "string" || !splitModelEntry(ref) || splitModelEntry(ref).model.startsWith("role:")) bad();
					const key = ref.toLowerCase();
					if (seen.has(key)) bad();
					seen.add(key);
				}
				row[role] = { candidates: [...list] };
				continue;
			}
			const ref = typeof entry === "string" ? entry : entry?.model;
			if (!splitModelEntry(ref) || splitModelEntry(ref).model.startsWith("role:")) bad();
			if (typeof entry === "string") row[role] = entry;
			else {
				if (!object(entry) || Object.keys(entry).some((k) => !["model", "fallbackModels"].includes(k))) bad();
				if (entry.fallbackModels !== undefined && modelListProblem(entry.fallbackModels) !== null) bad();
				row[role] = { model: ref, ...(entry.fallbackModels !== undefined ? { fallbackModels: [...entry.fallbackModels] } : {}) };
			}
		}
		out[project] = row;
	}
	return out;
}

/** The models a role entry names, in order: its one model, or its candidates (issue #1193). */
export function roleRefsOf(entry) {
	if (typeof entry === "string") return [entry];
	if (object(entry) && Array.isArray(entry.candidates)) return [...entry.candidates];
	return object(entry) && typeof entry.model === "string" ? [entry.model] : [];
}

/** A scope's role entries, the default's under the project's. */
export function roleEntriesFor(roles, project = null) {
	return { ...scopeOf(roles, "default"), ...(project && project !== "default" ? scopeOf(roles, project) : {}) };
}

/** Whether any role in the scope lists candidates (issue #1193): only then does the pickup ask what the host holds. */
export function scopeHasCandidates(roles, project = null) {
	return Object.values(roleEntriesFor(roles, project)).some((entry) => object(entry) && Array.isArray(entry.candidates));
}

/**
 * The role map as declared, role to model: a role with candidates names its first, which is what it would take on a host
 * that holds everything. The pickup replaces it with what this host holds (`resolveRoleCandidates`).
 */
export function roleMapFor(roles, project = null) {
	return Object.fromEntries(Object.entries(roleEntriesFor(roles, project)).map(([role, entry]) => [role, roleRefsOf(entry)[0]]));
}

/**
 * Each role's model on THIS host (issue #1193), from what it holds (`holds(ref)` -> `{ held, cls }`, role-holds.mjs):
 *   1. the job's own role first (`requested`, from `run.model: "role:<name>"`) takes its first held candidate; none held is
 *      `model-role-unheld`, refused as a missing key is. A job that names a model of its own anchors on that model's class;
 *   2. every other role takes its first held candidate in the same paid class as the job's (a `free` one, a zero-rated
 *      local model, sits beside either), the first paid one setting the class when the job's own is free. A role with
 *      none in that class is left out of this job's map, so a subagent asking for it gets the runner's own unknown-role
 *      answer and the job goes on. A job's routes are therefore never a subscription and a key at once
 *      (`auth-mixed-billing`), and nothing here moves to a paid candidate because a subscription ran out: a subscription
 *      candidate stays held, and its own step then waits.
 * Answers `{ chosen: { role: ref }, omitted: [role], main, cls, moved }`. A role without candidates is one candidate.
 *
 * Issue #1298, the pool picking up the slack: a candidate a role would take that is LIMITED (`holds` says so for a used-up
 * subscription, the optional `limited(ref)` for a cooldown or a full dollar window: `{ why, freeAt }` or null) gives way
 * to the next candidate the role lists that this host holds, that is not limited, and that is of EXACTLY its billing
 * class: a subscription to a subscription, a key to a key, a zero-rated model to a zero-rated one. None such keeps the
 * limited one, whose own step then waits, as before. So nothing moves to a paid candidate because a subscription ran
 * out (the 5 Dec rule), and with no `limited` and no limited hold the answer is the one it always was. `moved` lists
 * each move, `{ role, from, to, why }`, for the pickup's log.
 */
export async function resolveRoleCandidates({ entries, requested = null, own = null, holds, limited = null }) {
	const chosen = {};
	const omitted = [];
	const moved = [];
	let main = null;
	let cls = null;
	const limitOf = async (ref, h) => h?.limited ?? (typeof limited === "function" ? await limited(ref, h) : null) ?? null;
	// The candidate after `first` (index `at`) in `refs` that this host holds, is not limited and is of `first`'s class.
	const slackFor = async (role, refs, at, first) => {
		const why = await limitOf(refs[at], first);
		if (why === null) return refs[at];
		for (const ref of refs.slice(at + 1)) {
			const h = await holds(ref);
			if (!h?.held || h.cls !== first.cls || (await limitOf(ref, h)) !== null) continue;
			moved.push({ role, from: refs[at], to: ref, why: why.why ?? null });
			return ref;
		}
		return refs[at];
	};
	if (requested !== null) {
		const refs = roleRefsOf(entries[requested]);
		for (const [i, ref] of refs.entries()) {
			const h = await holds(ref);
			if (h?.held) {
				main = await slackFor(requested, refs, i, h);
				cls = h.cls;
				break;
			}
		}
		if (main === null) throw failure("model-role-unheld", "no candidate of the requested model role is held on this host");
		chosen[requested] = main;
	} else if (typeof own === "string") {
		main = own;
		const h = await holds(own);
		// Issue #1252: a model the job names that its subscription does not offer is not held, but its provider is still
		// bound to that subscription (`cls` beside `held: false`), so the job's other roles stay on the subscription's class.
		cls = h?.held ? h.cls : h?.cls ?? "api";
	}
	let paid = cls === "free" ? null : cls;
	for (const [role, entry] of Object.entries(entries)) {
		if (role === requested) continue;
		let pick = null;
		const refs = roleRefsOf(entry);
		for (const [i, ref] of refs.entries()) {
			const h = await holds(ref);
			if (!h?.held) continue;
			if (h.cls === "free" || paid === null || h.cls === paid) {
				pick = await slackFor(role, refs, i, h);
				if (h.cls !== "free" && paid === null) paid = h.cls;
				break;
			}
		}
		if (pick === null) omitted.push(role);
		else chosen[role] = pick;
	}
	return { chosen, omitted, main, cls, moved };
}

/** `holds` with its `limited` marks taken off, for a job that must keep its session's model (issue #1298). */
const stillHolds = (holds) => async (ref) => {
	const h = await holds(ref);
	if (!h?.limited) return h;
	const { limited: _limited, ...rest } = h;
	return rest;
};

/**
 * One snapshot is used for admission, endpoint slots and the runner. Failover may narrow it afterwards. `choice` (issue
 * #1193) is `resolveRoleCandidates`' answer for this host: each role then names the candidate it took, a role it left out
 * is absent from the map, and only the chosen models join the allowed list (`roleChoice` on the job says which).
 */
export function resolveModelRoles(job, roles, project = null, { authoredProvider = undefined, choice = null } = {}) {
	// A receiver or an old queued delivery cannot carry authority over the live map.
	const { modelRoles: _queuedMap, modelRole: _queuedRole, roleChoice: _queuedChoice, ...authored } = job;
	job = authored;
	const declared = roleMapFor(roles, project);
	const map = choice === null ? declared : Object.fromEntries(Object.keys(declared).filter((role) => Object.hasOwn(choice.chosen, role)).map((role) => [role, choice.chosen[role]]));
	const requested = typeof job.model === "string" && job.model.startsWith("role:") ? job.model.slice(5) : null;
	if (requested !== null && (!MODEL_ROLE_RE.test(requested) || !Object.hasOwn(declared, requested))) throw failure("model-role-unknown", "the requested model role is not declared in modelRoles");
	if (requested !== null && !Object.hasOwn(map, requested)) throw failure("model-role-unheld", "no candidate of the requested model role is held on this host");
	if (requested === null && Object.keys(map).length === 0) return job;
	let resolved = { ...job };
	if (requested !== null) {
		const ref = splitModelEntry(map[requested]);
		if (authoredProvider !== undefined && authoredProvider !== null && authoredProvider !== ref.provider) throw failure("model-role-provider-conflict", "run.provider conflicts with its model role provider");
		const entry = scopeOf(roles, project)[requested] ?? scopeOf(roles, "default")[requested];
		resolved = { ...resolved, ...ref, modelRole: requested };
		// Issue #1193: a role of candidates already walks them on each host, and a trigger's own fallback list beside it
		// would walk a second list after the pick.
		if (job.fallbackModels !== undefined && object(entry) && Array.isArray(entry.candidates)) throw failure("model-roles-invalid", "declare fallbackModels or candidates, not both");
		if (job.fallbackModels !== undefined && typeof entry !== "string" && entry.fallbackModels !== undefined) throw failure("model-roles-invalid", "declare fallbackModels on the role or the trigger, not both");
		if (typeof entry !== "string" && entry.fallbackModels !== undefined) resolved.fallbackModels = [...entry.fallbackModels];
	}
	const refs = [...(job.models ?? [`${resolved.provider}/${resolved.model}`]), ...Object.values(map)];
	for (const entry of Object.values(roleEntriesFor(roles, project))) if (typeof entry !== "string" && Array.isArray(entry.fallbackModels)) refs.push(...entry.fallbackModels);
	const models = [...new Set(refs)];
	if (modelListProblem(models) !== null) throw failure("model-roles-invalid", "the role-expanded allowed-model list is invalid or exceeds 16 models");
	return { ...resolved, models, modelRoles: map, ...(choice !== null ? { roleChoice: { main: choice.main, cls: choice.cls, chosen: { ...choice.chosen }, omitted: [...choice.omitted] } } : {}) };
}

/**
 * The checks the pickup makes on a job's own model fields before its model selection reads anything (index.mjs, issue
 * #1145): an auxiliary model grant needs its own explicit ceiling and a job cap (defaults may narrow an authored grant,
 * but cannot create either), `auth-route-unbounded`; and a random model pool cannot sit beside a fixed `provider`,
 * `model` or `fallbackModels`, `model-selection-policy-changed`. Pure, of the queued data alone. The worker asks it
 * first, in that order, and the console's model role edit preview asks it before the role step, so a job these refuse
 * whatever the role map says is never named by a role reason. Answers `{ pass: true }` or `{ refused }`.
 */
export function pickupModelPrecheck(data) {
	if (data.auxiliaryModels !== undefined && (auxiliaryModelsProblem(data.auxiliaryModels, data.models) !== null || !(effectiveCostCapMicros(data.maxCostUsd, null) > 0))) return { refused: "auth-route-unbounded" };
	if (data.modelSelection !== undefined && ["provider", "model", "fallbackModels"].some((key) => data[key] !== undefined)) return { refused: "model-selection-policy-changed" };
	return { pass: true };
}

/**
 * Does a step after the model role step pick this job's model (index.mjs, issue #1150)? A random pool draws a candidate, a
 * fallback list walks its models, and a recovery runs on its checkpoint's model; the processor's model gates
 * (`pickupModelGates`, model-catalog.mjs) then read the job that step answers. `job` is the role step's. ONE predicate for
 * the worker's model selection and the console's model role edit preview, which cannot know the pick (it reads cooldowns,
 * windows, endpoint slots, subscriptions, a previous attempt and the checkpoint), and so judges such a job by what the
 * step reads off it.
 */
export function modelPickedLater(job) {
	return job.modelSelection !== undefined || job.fallbackModels !== undefined || (job.recover === true && Boolean(job.recoveryOf));
}

/**
 * A job that takes no role map: it names its models itself, and its runner refuses a map beside its own input
 * (`assertWatchCompatible`, image/runner/src/watch.mjs). A watch investigation, an answer draft, a workflow step (issue #789, #1219's
 * lab), and since issue #1240's reviews the four that were never named here: a council, a model pool check, a question grouping
 * and a dispatcher's decision. Those have no base commit, and a map is staged with the agent files of one (`stageModelRoleInputs`), so on
 * a deployment with a map each failed before its container started.
 */
const takesNoRoles = (data) => Boolean(data.watch || data.answerDraft || data.workflowStep || data.council || data.modelPoolCheck || data.questionGrouping || data.dispatcherDecision);

/**
 * Whether the pickup adds the models of the role map to what this job may call (issue #1859). A draft pi writes reads no map, and a drafted fix
 * stays on its one model (`onOneModel`). The estimate a person confirms asks this, so both count the same models.
 */
export const roleModelsJoin = (data) => !(takesNoRoles(data) || data.taskDraft || data.fixDraft);

/**
 * A drafted fix (issue #1314) may be made by a role, and takes that role's one model and no more: its runner starts nobody and
 * refuses a map, and its cap is told to a person for the model named beside it.
 */
function onOneModel({ modelRoles: _map, roleChoice: _choice, fallbackModels: _next, ...job }) {
	return { ...job, models: [`${job.provider}/${job.model}`] };
}

/**
 * The pickup's model role step (issue #1145): ONE function for the worker's model selection (index.mjs) and the console's
 * model role edit preview, which asks it about every job in line under the role map as it stands and as proposed, so the
 * jobs the preview names are the ones the worker refuses, by the reason it records. The effective job first
 * (`effectiveJobOf`: the deployment default fills a job that names no model, a default that is a role included, and the
 * deployment's allowed-model list one that names no list), then the live role map in the job's `project`. A job of
 * `takesNoRoles` reads no map (`readRoles` is not asked), so a role it names is refused whatever the map says; a
 * random pool's job is never refused here, the map's aliases only join it.
 *
 * Answers `{ pass: true, job }`, the job every later step reads, or `{ refused }`, the reason a role refuses it with
 * (`model-role-unknown`, `model-role-provider-conflict`, `model-roles-invalid`), a map the reader refuses with a reason
 * included. Any other failure of the reader throws, for the caller to retry as before.
 */
export async function pickupModelRoles(data, { settings, allowedModels = null, readRoles = () => ({}), project = null, log = () => {}, holds = null, limited = null } = {}) {
	const base = effectiveJobOf(data, settings, allowedModels, log);
	try {
		const roles = takesNoRoles(data) || data.taskDraft ? {} : await readRoles();
		const aliases = roleMapFor(roles, project);
		if (base.modelSelection !== undefined) return { pass: true, job: { ...base, ...(Object.keys(aliases).length ? { modelRoles: aliases } : {}) } };
		// Issue #1193: a scope with a role of candidates is resolved against what this host holds, before the map is taken.
		let choice = null;
		if (typeof holds === "function" && scopeHasCandidates(roles, project)) {
			const requested = typeof base.model === "string" && base.model.startsWith("role:") ? base.model.slice(5) : null;
			const entries = roleEntriesFor(roles, project);
			if (requested !== null && (!MODEL_ROLE_RE.test(requested) || !Object.hasOwn(entries, requested))) throw failure("model-role-unknown", "the requested model role is not declared in modelRoles");
			const own = requested === null && typeof base.provider === "string" && typeof base.model === "string" ? `${base.provider}/${base.model}` : null;
			// Issue #1298: a continuation (a resume, a parked reply, an approval) and a recovery keep the session's model, so a
			// limited candidate moves no role of theirs; every other job's roles may move within their class.
			const keeps = base.resume === true || base.parkedReply === true || Boolean(base.approvalRequestId) || Boolean(base.recoveryOf);
			// The seam is asked about each candidate with the EFFECTIVE job (`base`), which carries the cost cap a dollar
			// window is judged against; queued job data carries only `maxCostUsd`.
			const choose = (asks) => resolveRoleCandidates({ entries, requested, own, holds: keeps ? stillHolds(asks) : asks, limited: keeps || typeof limited !== "function" ? null : (ref, hold) => limited(ref, base, hold) });
			choice = await choose(holds);
			// Issue #1751: the models of every role join the job's, and one of another provider closes the plan's credit for all of them. That is
			// known only now, so the roles are then chosen once more by what the whole job may call (`over`, role-holds.mjs).
			const all = typeof holds.over === "function" ? resolveModelRoles(base, roles, project, { authoredProvider: data.provider, choice }).models ?? [] : [];
			if (new Set(all.map((ref) => splitModelEntry(ref)?.provider)).size > 1) choice = await choose(holds.over(all));
		}
		const job = resolveModelRoles(base, roles, project, { authoredProvider: data.provider, choice });
		return { pass: true, job: data.fixDraft ? onOneModel(job) : job, ...(choice?.moved?.length ? { moved: choice.moved } : {}) };
	} catch (error) {
		if (typeof error?.modelSelectionReason === "string") return { refused: error.modelSelectionReason };
		throw error;
	}
}
