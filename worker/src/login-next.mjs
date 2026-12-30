/**
 * Going on with the next login (issue #1605, `REQ-WORK-LOGINS`): where a person allowed it, a job whose own login is at its limit
 * runs on the next login of that person's list. The one place that moves a job from one login to another.
 *
 * The list is `next` in the host's connections file (auth-policy.mjs), a person's alone: per provider the logins in order, and the
 * field in which they say they read the plans' terms. Without it nothing here answers anything, and the job waits as it always did.
 *
 * NEVER PAST WHAT THE WORK IS HELD TO (issue #1778, login-limits.mjs). Where its project or its automation says which logins it may use,
 * `allowed`, the list is what both have, in the order the work uses them. One login alone leaves nothing to move to, so the job waits for it.
 *
 * WHEN. At a pickup, for a job that is new work and no login is written down for: never inside an attempt, for a later attempt,
 * a recovery or a run that goes on after an answer. Decided by the machine that keeps the job's own login, since only that one
 * reads its state, and written down at once (login-pins.mjs) before anything else is asked.
 *
 * AGAIN AT EACH LOOK, until a container starts. The list first (login-source.mjs `movedOf`): one that was switched off, or whose terms
 * were withdrawn, puts the job back. Then the logins, by the machine that keeps the job's own: room on that one and the job goes back;
 * else the first of the list that stands; else it is back on its own, waits and names it. Another machine, which has the next login
 * and not the own, moves nothing on: where it cannot start the job on it for a reason it publishes (`waits`), it puts the job back and leaves
 * it to the first. So one look makes one move at most, only one machine ever moves a job on, and what the other found it can read. A
 * draw a pool made on the login a job leaves is given up with it, since nothing started on it. A job that turns out to resume a conversation goes back too.
 *
 * THE CREDIT that comes with a plan (issue #1606, `REQ-PLAN-CREDIT`) goes before the plan of the next login (issue #1751, what-pays.mjs): the
 * job's own login's credit first, and then each login of the list by its plan and by its credit. A job is moved to a credit only where that
 * would let it start now, and that is written with the move (`credit`), so the machine that has it knows it was no plan it came for.
 *
 * THE MOST ROOM (issue #1778). Where a group chose the login and takes the one with the most room, the list is put in that order first: the most
 * left of its tightest limit goes first, and one that is full last. Only where every login of it that is not full says how much it has, by a new reading: an old one, one that
 * is missing and a login that is signed out leave the group in its own order, and by that the job stays where it was. A job that was moved for room keeps that login while it has
 * any, so two that are close do not take turns. Two jobs that start at once read the same, and may take the same one.
 *
 * FULL is one thing: the plan's own limit, read and standing (`exhausted`), for every model the job could start on. Not the part of
 * a plan its owner keeps back, not a login that is signed out, and not a reading nobody could make: then the job waits, or ends,
 * by that name. ROOM is asked of each login of the list for itself, its own reserve with it. A login that would only be tried again
 * after an unknown reset has none: one job tries that, on the login it belongs to. PAID EXTRA USAGE is room of no login here, the job's own
 * included (`extraUsageCreditMicros`, `planOnly`): it is money on the bill, so a job starts on it only where nothing of this list moved it,
 * and then on its own login alone (subscription-runtime.mjs `check`).
 *
 * FULL IN PART (issue #1751). A login can be full for one model of a job and have room for another, which something else holds: a cooldown, a
 * price nobody knows. Then the job is not on the list, and its model step ends at paid extra usage. Before that is spent the list is
 * asked once more, for the models that are full alone (`beforePaid`), and a job it moves carries `part` with its move, so the next look asks the same.
 *
 * Reads and free usage reads alone; it calls no model.
 */
import { hostAgainstNeeds, jobNeeds } from "./capabilities.mjs";
import { withLogins } from "./job-logins.mjs";
import { narrowedLists } from "./login-limits.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { roleEntriesFor, roleRefsOf } from "./model-roles.mjs";
import { makeSubscriptionRuntime, planIsFull } from "./subscription-runtime.mjs";
import { LOGIN_PASSED_MAX } from "./login-pins.mjs";
import { DEFER_TIME_MAX_MS } from "./defer-reasons.mjs";
import { LOGIN_SIGNED_OUT_WAIT } from "./subscription-wait.mjs";
import { publishedCredits } from "./plan-credit-runtime.mjs";
import { publishedSubscriptions } from "./subscription-status.mjs";
import { whatPays } from "./what-pays.mjs";

/** Refs by their provider. */
export const byProvider = (refs) => {
	const map = new Map();
	for (const ref of new Set(refs)) { const at = splitModelEntry(ref); if (at) map.set(at.provider, [...(map.get(at.provider) ?? []), ref]); }
	return map;
};

/**
 * The models a job could start on, `mains`, one of which is enough, and its auxiliary models, `aux`, which it has all of: each a map
 * of a provider to its refs. A role stands for every model it may take. A role nobody knows gives none, and the model step refuses it.
 */
export function modelsAsked(job, { modelRoles = {}, project = null } = {}) {
	const entries = roleEntriesFor(modelRoles, project);
	const refsOf = (model, provider) => {
		if (typeof model !== "string" || !model.startsWith("role:")) return [`${provider}/${model}`];
		const entry = entries[model.slice(5)];
		return [...roleRefsOf(entry), ...(Array.isArray(entry?.fallbackModels) ? entry.fallbackModels : [])];
	};
	const roots = job.modelSelection !== undefined ? job.modelSelection.candidates ?? [] : [...refsOf(job.model, job.provider), ...(job.fallbackModels ?? [])];
	return { mains: byProvider(roots), aux: byProvider(job.auxiliaryModels ?? []) };
}

/**
 * Whether the credit of a login of `provider` could pay for the whole job once it runs a model of it: nothing else the job may call is
 * another provider's. A pool's and a list's candidates each stand for themselves; any other job may call its whole allowed list.
 */
export function creditCouldPay(job, provider, { aux }) {
	const listed = job.modelSelection === undefined && job.fallbackModels === undefined ? [...byProvider(job.models ?? []).keys()] : [];
	const roles = [job.watchDecisionModel, job.questionGroupModel, job.answerDecisionModel].map((role) => role?.provider).filter(Boolean);
	return [...aux.keys(), ...listed, ...roles].every((one) => one === provider);
}

/** Whether a job asks models of more than one provider (`modelsAsked`): it goes on with a next login of its own login's machine alone. */
export const heldToItsMachine = ({ mains, aux }) => new Set([...mains.keys(), ...aux.keys()]).size > 1;

/** The job as one model of it alone, on the login `id` and past no plan's end but by its credit: what the subscription check judges. */
function onLogin(job, ref, id, credit) {
	const { provider, model } = splitModelEntry(ref);
	const { auxiliaryModels: _aux, modelSelection: _pool, fallbackModels: _list, ...rest } = job;
	return withLogins({ ...rest, provider, model, models: [ref] }, { [provider]: id }, { planOnly: [provider], ...(credit ? { payers: {} } : {}) });
}

/**
 * How a login stands for a job: `{ state: "full", until }`, `{ state: "room" }`, `{ state: "unread" }` where its usage is older than
 * a start allows and only its own machine can read it, or `{ state: "unknown" }` for anything else that keeps the job off it. `waits` with
 * it where the login itself says no, by a wait or with only its retest left, and not a reading that failed or a refusal. `left` with room is how much (`roomLeft`), null where that can't be compared, and 0 where only the part its owner keeps back is left. `check` answers for
 * one model and one login; `cools(refs, id)`, where room is asked for, says whether its provider refused every model the job could start on just now on that login: then none is left, `cools`; `readUsage(id)`, where this machine keeps the login, reads the plan once and says whether it could. A full one says `credit: true` where the job could start on its credit.
 */
export async function loginStands(job, provider, id, { mains, aux, check, readUsage = null, cools = null }) {
	let read = false;
	const credit = creditCouldPay(job, provider, { aux });
	const ask = async (ref) => {
		let answer = await check(onLogin(job, ref, id, credit));
		if (answer.ok && answer.managed?.some?.((row) => row.needsUsage)) {
			if (readUsage === null) return { state: "unread" };
			if (read || (await readUsage(id)) !== true) return { state: "unknown" };
			read = true;
			answer = await check(onLogin(job, ref, id, credit));
			if (answer.ok && answer.managed.some((row) => row.needsUsage)) return { state: "unknown" };
		}
		if (planIsFull(answer)) return { state: "full", waits: true, until: Number.isSafeInteger(answer.status.until) ? answer.status.until : null };
		const paid = answer.ok === true ? answer.managed?.find?.((row) => row.onCredit === true) : undefined;
		if (paid) return { state: "full", waits: true, until: paid.planUntil ?? null, credit: true };
		if (answer.ok !== true) return { state: "unknown", waits: typeof answer.wait === "string", ...(answer.wait === "subscription-reserve" ? { left: 0 } : {}), ...(answer.wait === LOGIN_SIGNED_OUT_WAIT ? { signedOut: true } : {}) };
		return !(answer.managed?.length > 0) ? { state: "unknown" } : answer.managed.some((row) => row.trial) ? { state: "unknown", waits: true } : { state: "room", left: answer.managed.find((row) => row.provider === provider)?.room ?? null };
	};
	const roots = [];
	for (const ref of mains.get(provider) ?? []) roots.push(await ask(ref));
	const others = [];
	for (const ref of aux.get(provider) ?? []) others.push(await ask(ref));
	const at = (rows, pick) => { const known = rows.map((row) => row.until); return known.includes(null) ? null : pick(...known); };
	const full = others.filter((row) => row.state === "full");
	const paid = [...roots, ...others].some((row) => row.credit === true) ? { credit: true } : {};
	if (roots.length > 0 && roots.every((row) => row.state === "full")) {
		const root = at(roots, Math.min), other = full.length === 0 ? 0 : at(full, Math.max);
		return { state: "full", waits: true, until: root === null || other === null ? null : Math.max(root, other), ...paid };
	}
	if (full.length > 0) return { state: "full", waits: true, until: at(full, Math.max), ...paid };
	const waits = (roots.length > 0 && roots.every((row) => row.waits === true)) || others.some((row) => row.waits === true);
	const best = roots.length === 0 || roots.some((row) => row.state === "room") ? "room" : roots.some((row) => row.state === "unread") ? "unread" : "unknown";
	// One of the models it could start on is enough, and it calls every helper model.
	const lefts = roots.filter((row) => row.state !== "full").map((row) => row.left ?? null), ofRoots = roots.length === 0 ? 100 : lefts.includes(null) ? null : Math.max(...lefts), ofOthers = others.map((row) => row.left ?? null);
	const left = ofRoots === null || ofOthers.includes(null) ? null : Math.min(ofRoots, ...ofOthers);
	const cold = cools !== null && roots.length > 0 && (await cools(mains.get(provider), id)) === true;
	return { left: cold ? 0 : left, ...(cold && { cools: true }), ...([...roots, ...others].some((row) => row.signedOut) && { signedOut: true }), state: [best, ...others.map((row) => row.state)].reduce((worst, one) => (worst === "unknown" || one === "unknown" ? "unknown" : worst === "unread" || one === "unread" ? "unread" : "room")), ...(waits && { waits }) };
}

/**
 * The logins of `list` with the most room first, `rows` how each stands (`loginStands`), or null where they can't be compared. Those with as much go in the list's order, and so
 * do the ones that are full, last.
 */
export function byRoom(list, rows) {
	const at = (id) => rows.get(id), open = list.filter((id) => at(id).state !== "full");
	if (open.length === 0 || !open.every((id) => Number.isFinite(at(id).left)) || !open.some((id) => at(id).left > 0)) return null;
	return [...open.sort((a, b) => at(b).left - at(a).left || list.indexOf(a) - list.indexOf(b)), ...list.filter((id) => at(id).state === "full")];
}

/** What a job says of a login it is not on (`LOGIN_PASSED`, login-pins.mjs). `room` is how much the one that was taken for its room has, null where the order decided. */
function passedOf(id, stands, room) {
	if (stands.state === "full") return { id, why: "full", ...(Number.isSafeInteger(stands.until) && stands.until >= 0 && stands.until <= DEFER_TIME_MAX_MS ? { until: stands.until } : {}) };
	if (stands.signedOut === true || stands.cools === true) return { id, why: stands.signedOut === true ? "signed-out" : "cooling" };
	if (stands.waits === true && stands.left === 0) return { id, why: "reserve" };
	return { id, why: !Number.isFinite(stands.left) ? "not-known" : room === null ? "later" : stands.left < room ? "less-room" : "as-much" };
}

/**
 * The logins of `job` after the lists had their say: `{ moved, frees }`. `moved` is `{ provider: { from, to } }`, the first login of the
 * list with room for each provider whose own login is full; `frees`, for a provider none of whose logins has room, the one that
 * comes free first, `{ id, until }`. A login whose credit would do is the job's before the plan of the one after it: `credit: true` in `moved`, unless it is
 * the job's own, which it then stays on, and no wait is said of either. A login that is not on its provider's list keeps its work: the list says which logins stand in for each
 * other. `stands(provider, id)` is `loginStands` for the machine that keeps it. `again` the providers whose list was opened
 * for this job before: for those only room on the own login ends the search, and not that it waits for something else now.
 *
 * `prefer` provider to "room" where the work's group takes the login with the most (login-limits.mjs), and `keeps` the login such a job was moved to before. With it `how`,
 * for each provider with a list: `{ by, passed }`, "room", "kept" or "order" by which the login was found, nothing where it is the first of its order and no other was passed over, and each other login of the machine's list with why it is not that one.
 * Where room was asked for, a login of the work that is not on the machine's list with it is named too: it is never compared.
 */
export async function nextLogins({ logins, lists: all, allowed = {}, prefer = {}, keeps = {}, providers, stands: ask, again = [] }) {
	const lists = narrowedLists(all, allowed), moved = {}, frees = {}, how = {};
	for (const provider of providers) {
		const own = logins?.[provider];
		const list = Object.hasOwn(lists ?? {}, provider) ? lists[provider].logins : [];
		const room = prefer[provider] === "room", listed = all?.[provider]?.logins ?? [];
		const unlisted = (id) => (room ? (allowed[provider] ?? []).filter((one) => one !== id && (!listed.includes(one) || !listed.includes(id))).map((one) => ({ id: one, why: "not-listed" })) : []);
		if (typeof own !== "string" || !list.includes(own)) {
			if (typeof own === "string" && unlisted(own).length > 0) how[provider] = { by: "order", passed: unlisted(own).slice(0, LOGIN_PASSED_MAX) };
			continue;
		}
		const seen = new Map(), stands = async (_, id) => { if (!seen.has(id)) seen.set(id, await ask(provider, id)); return seen.get(id); };
		const said = (by, id) => {
			// One that stays where it was moved has no less room to speak of in the others.
			const passed = [...(by === "kept" ? [] : list.filter((one) => one !== id && seen.has(one)).map((one) => passedOf(one, seen.get(one), by === "room" ? seen.get(id).left : null))), ...unlisted(id), ...listed.filter((one) => !list.includes(one)).map((one) => ({ id: one, why: "not-allowed" }))].slice(0, LOGIN_PASSED_MAX);
			if (by !== "order" || passed.length > 0) how[provider] = { by, passed };
		};
		if (room && list.length > 1) {
			for (const id of list) await stands(provider, id);
			const stays = list.includes(keeps[provider]) && seen.get(keeps[provider]).state === "room" && seen.get(keeps[provider]).left > 0 ? keeps[provider] : null;
			const most = byRoom(list, seen)?.[0] ?? null, best = stays ?? most;
			if (best !== null) {
				if (best !== own || again.includes(provider)) moved[provider] = { from: own, to: best, room: true };
				said(stays !== null && stays !== most ? "kept" : "room", best);
				continue;
			}
		}
		const now = await stands(provider, own);
		if (now.state !== "full" && (now.state === "room" || !again.includes(provider))) { said("order", own); continue; }
		const waits = now.state === "full" ? [{ id: own, until: now.until }] : [];
		const paid = await whatPays({
			credit: () => (now.state === "full" && now.credit === true ? { id: own } : null),
			next: async () => {
				for (const id of list) {
					if (id === own) continue;
					const next = await stands(provider, id);
					const pays = await whatPays({ plan: () => (next.state === "room" || next.state === "unread" ? { id } : null), credit: () => (next.state === "full" && next.credit === true ? { id, credit: true } : null) });
					if (pays !== null) return pays.got;
					if (next.state === "full") waits.push({ id, until: next.until });
				}
				return null;
			},
		});
		if (paid?.by === "next") moved[provider] = { from: own, to: paid.got.id, ...(paid.got.credit ? { credit: true } : {}) };
		if (paid !== null) { if (paid.by === "credit" || paid.got.credit) frees[provider] = null; } else frees[provider] = waits.filter((row) => row.until !== null).sort((a, b) => a.until - b.until).map(({ id, until }) => ({ id, until }))[0] ?? null;
		said("order", paid?.by === "next" ? paid.got.id : own);
	}
	return { moved, frees, how };
}

/** `asked` with only the models that the job's own login stops: `full(provider, refs)` says so of refs of one provider. */
async function fullOf(asked, full) {
	const mains = new Map();
	for (const [provider, refs] of asked.mains) {
		const stopped = [];
		for (const ref of refs) if (await full(provider, new Map([[provider, [ref]]]))) stopped.push(ref);
		if (stopped.length > 0) mains.set(provider, stopped);
	}
	return { ...asked, mains };
}

/** Whether a job may be moved at all: new work whose first attempt has not begun, and whose conversation, if it goes on with one, is known now. */
export function mayTakeNext(job, source) {
	const data = job.data ?? {};
	if (source.pinned || source.goesOn || (job.attemptsMade ?? 0) > 0 || (job.stalledCounter ?? 0) > 0) return false;
	// What goes on with a run, also where nothing says any more which one.
	if (GOES_ON.some((key) => data[key] !== undefined && data[key] !== false)) return false;
	// Whether there is a conversation to resume is known only once the workspace is there: for an issue the move is then taken back
	// (login-source.mjs `makeSettleLogins`), and a pull request, whose branch has nearly always had a run, is not moved to begin with.
	return !(data.resume === true && data.target?.type !== "issue");
}
/**
 * What a job says of its logins after `providers` were looked at: `how` as found (`nextLogins`), over `chose`, what the choice itself said. A login its group put first for
 * some hours was chosen by those only while the job is on it: one the list moved it to was not. What an earlier look said of a provider is not said again.
 */
const howAfter = ({ was = {}, chose = {}, how, moved, logins, providers }) => ({
	...Object.fromEntries(Object.entries(was).filter(([provider]) => !providers.includes(provider))),
	...Object.fromEntries(providers.flatMap((provider) => {
		const hours = chose?.[provider]?.by === "hours" && (moved[provider]?.to ?? logins[provider]) === logins[provider], one = how[provider];
		return one === undefined ? (hours ? [[provider, chose[provider]]] : []) : [[provider, one.by === "order" && hours ? { ...one, by: "hours" } : one]];
	})),
});
/** Whether `source` is a job's own pin that a list wrote and no container was asked for since. What it says is judged again at each look. */
const isMoved = (source) => source.own === true && Boolean(source.moved);
/** The fields of a job that goes on with a run: a recovery, an approval's answer, a question's and a reply to a parked conversation. */
const GOES_ON = Object.freeze(["recoveryOf", "approvalRequestId", "questionAnswer", "questionContinuation", "parkedReply"]);

/**
 * The pickup's half. `lists()` this host's `next`, `keeps` and `ownerOf` as login-place.mjs has them, `check` the runtime's, `readUsage(id)`
 * true where the plan could be read.
 * `elsewhere(job, host)` the check of another machine, from what it published, or null where that cannot be read, it is not
 * there, or it lacks something this job needs. `write(job, source)` writes the decision down. `giveUp(job, providers)` ends the
 * draw a pool made on one of these providers, before the job is on another login of it: nothing started on it.
 *
 * Answers `{ source, frees }`, `source` the one it was given where nothing moves. A read that fails throws, for the pickup's own retry.
 */
export function makeNextLogins({ lists, keeps, ownerOf, check, readUsage, elsewhere = async () => null, giveUp = async () => {}, cools = null, write, log = () => {} }) {
	/** Whether a job held at its start by the limit of the login `id`, read just then, may be moved at its next pickup, so that one is now. */
	const standsIn = async (job, source, id) => {
		if (!Object.values(source.logins ?? {}).includes(id)) return false;
		if (isMoved(source)) return Object.keys(source.moved).some((provider) => source.logins[provider] === id);
		// Held to this one login, it waits for it: there is nothing to look at again.
		return mayTakeNext(job, source) && Object.values(narrowedLists(await lists().catch(() => ({})), source.allowed)).some((list) => list.logins.includes(id) && list.logins.length > 1);
	};
	/**
	 * `source` as decided now, `to` a login for each provider that has one of its list, `credits` the ones it is on for their credit, `rooms` those with the most room and `part`
	 * where only some of its models were full, written down where it differs. Where nothing moves, `moved` is the one it had.
	 */
	const settle = async (job, source, to, { credits = [], rooms = [], how = source.how, part = false } = {}) => {
		const next = { ...source, logins: { ...source.logins }, why: { ...source.why }, pinned: true, own: true, moved: { ...source.moved }, how, judged: true };
		for (const [provider, id] of Object.entries(to)) {
			// The word of who chose the own login is kept: a job that is put back has it again.
			const { from, why, part: was = false } = next.moved[provider] ?? { from: source.logins[provider], why: source.why?.[provider] ?? "default" };
			next.moved[provider] = { from, why, ...(credits.includes(provider) && id !== from ? { credit: true } : {}), ...(rooms.includes(provider) && id !== from ? { room: true } : {}), ...((part || was) && id !== from ? { part: true } : {}) };
			next.logins[provider] = id;
			next.why[provider] = id === next.moved[provider].from ? next.moved[provider].why : "next";
		}
		const changed = Object.keys(to).filter((provider) => source.logins[provider] !== next.logins[provider]);
		if (changed.length === 0 && Object.keys(to).every((provider) => (source.moved?.[provider]?.credit ?? false) === (next.moved[provider].credit ?? false))) return { ...source, how, judged: true };
		// The draw first: without it and with the old login written down, the next look only draws again.
		if (changed.length > 0) await giveUp(job, changed);
		await write(job, next);
		for (const provider of changed) log("login_next", { jobId: job.id, provider, from: source.logins[provider], to: next.logins[provider] });
		return next;
	};
	/** The own login of each provider that was moved, and `source` with all of them on it again. */
	const ownOf = (source) => Object.fromEntries(Object.entries(source.moved).map(([provider, { from }]) => [provider, from]));
	/** And what is said of them then: what the choice itself did, since no list was asked. */
	const ownHow = (source) => howAfter({ was: source.how, chose: source.chose, how: {}, moved: {}, logins: ownOf(source), providers: Object.keys(source.moved) });
	/** `next` where a login moved, else the very `source` that was asked of: who asks tells the two apart by that. */
	const orSame = (source, next) => (next.moved === source.moved ? source : next);
	const putBack = async (job, source) => orSame(source, await settle(job, source, ownOf(source), { how: ownHow(source) }));
	/**
	 * What the lists make of `job` now, with nothing written: `to` the login of each provider that has one of its list, `credits` those it is on for their
	 * credit. `part` judges only the models its own login is full for, as a job that was moved that way is judged at each look.
	 */
	const decide = async (job, source, { asked, base, ownQueue = false }, part = false) => {
		const same = { to: null, frees: {} };
		const again = isMoved(source);
		if (!again && !mayTakeNext(job, source)) return same;
		if (again) {
			for (const [provider, { from, credit = false }] of Object.entries(source.moved)) {
				if (await keeps(provider, from)) continue;
				const id = source.logins[provider];
				if (id === from || !(await keeps(provider, id))) return same;
				// Its plan turned out full, and only its credit is left: whether another plan has room is the first machine's to say.
				const stands = await loginStands(base, provider, id, { ...asked, check, readUsage });
				if (stands.waits !== true || (stands.credit === true && credit)) return same;
				return { to: ownOf(source), how: ownHow(source), frees: {} };
			}
		}
		const own = again ? ownOf(source) : {};
		const logins = { ...source.logins, ...own };
		const all = await lists();
		const inPart = part || (again && Object.values(source.moved).some((one) => one.part === true));
		// A job that was moved goes back for room alone, as one that was moved for its whole login does (`again` below): an own login that is signed
		// out, or whose paid extra usage was turned off since, has none.
		const stops = (state) => (again ? state !== "room" : state === "full");
		const of = !inPart ? asked : await fullOf(asked, async (provider, mains) => typeof logins[provider] === "string" && (await keeps(provider, logins[provider]))
			&& stops((await loginStands(base, provider, logins[provider], { mains, aux: new Map(), check, readUsage })).state));
		if (inPart && of.mains.size === 0) return again ? { to: own, how: ownHow(source), frees: {} } : same;
		const every = new Set([...of.mains.keys(), ...of.aux.keys()]);
		// One that goes by room and has no list is looked at too: that is why it compares nothing, and it is said.
		const providers = [...every].filter((provider) => Object.hasOwn(all ?? {}, provider) || source.prefer?.[provider] === "room");
		if (!again && providers.length === 0) return same;
		const checks = new Map();
		const stands = async (provider, id) => {
			const ask = { ...of, cools: source.prefer?.[provider] === "room" ? cools : null };
			if (await keeps(provider, id)) return loginStands(base, provider, id, { ...ask, check, readUsage });
			// Only the machine that keeps the job's own login decides, and a job on this machine's own queue is met by no other. A job of
			// more than one provider stays here too: what it has for the other one, a login or a key, is this machine's.
			if (id === logins[provider] || ownQueue || heldToItsMachine(asked)) return { state: "unknown" };
			const host = await ownerOf(provider, id);
			if (host === null) return { state: "unknown" };
			if (!checks.has(host)) checks.set(host, await elsewhere(job, host));
			return checks.get(host) === null ? { state: "unknown" } : loginStands(base, provider, id, { ...ask, check: checks.get(host) });
		};
		const { moved, frees, how } = await nextLogins({ logins, lists: all, allowed: source.allowed, prefer: source.prefer, keeps: Object.fromEntries(Object.entries(again ? source.moved : {}).filter(([, one]) => one.room === true).map(([provider]) => [provider, source.logins[provider]])), providers, stands, again: Object.keys(own) });
		return { to: { ...own, ...Object.fromEntries(Object.entries(moved).map(([provider, { to }]) => [provider, to])) }, credits: Object.keys(moved).filter((provider) => moved[provider].credit), rooms: Object.keys(moved).filter((provider) => moved[provider].room), how: howAfter({ was: source.how, chose: source.chose ?? source.how, how, moved, logins, providers }), frees };
	};
	const takeNext = async (job, source, asked) => {
		const { to, frees, ...found } = await decide(job, source, asked);
		return { source: to === null ? source : await settle(job, source, to, found), frees };
	};
	/**
	 * Asked once the job's model is known and would start on paid extra usage: `source` as it is where no next login has room for a model that is
	 * full here, else what it is on now, written down. The job is then taken up again, so its model is chosen for that login.
	 */
	const beforePaid = async (job, source, asked) => {
		const { to, frees: _frees, ...found } = await decide(job, source, asked, true);
		return to === null ? source : orSame(source, await settle(job, source, to, { ...found, part: true }));
	};
	return Object.assign(takeNext, { stands: standsIn, putBack, beforePaid });
}

/** The subscription check of `host` as it would answer itself, from what it published. A fact it did not publish is a login nobody can judge from here. */
export function publishedCheck(status, host, { now, lookup, reserveGranted, creditMarked }) {
	const unread = (what) => { throw Object.assign(new Error(`not published: ${what}`), { unpublished: true }); };
	const reserve = status.connections.find((one) => one.ownerHost === host && Number.isSafeInteger(one.reservePercent))?.reservePercent ?? null;
	const credits = publishedCredits({ viewOf: (id) => status.connections.find((one) => one.id === id && one.ownerHost === host)?.credit ?? null, marked: creditMarked });
	const there = makeSubscriptionRuntime({ ...publishedSubscriptions(status, host, { now, unread }), credits, now, lookup, quotaReservePercent: reserve, ...(reserveGranted ? { reserveGranted } : {}), packageRootFor: () => ({ root: "published" }) });
	return async (job) => {
		try { return await there.check(job); }
		catch (error) { if (error?.unpublished) return { ok: false, reason: "not-published" }; throw error; }
	};
}

/**
 * The same decision for a page that says what a new job would do now (pickup-read.mjs): each login judged by what its own machine
 * published, on the list of the machine that keeps the job's login. `logins` where nothing moves or the status does not say, and `how` as in
 * `nextLogins`. `part` as `beforePaid` asks it.
 */
export async function nextPublished({ logins, allowed = {}, prefer = {}, how: was = {}, status, host, base, asked: all, part = false, cools = null, ...more }) {
	const known = status?.hosts?.[host]?.logins ?? {};
	const asked = !part ? all : await fullOf(all, async (provider, mains) => {
		const keeper = known[logins?.[provider]]?.ownerHost;
		return status?.hosts?.[keeper] !== undefined && (await loginStands(base, provider, logins[provider], { mains, aux: new Map(), check: publishedCheck(status, keeper, more) })).state === "full";
	});
	const every = [...new Set([...asked.mains.keys(), ...asked.aux.keys()])];
	const moves = {}, how = {}, looked = [];
	for (const provider of every) {
		const owner = known[logins?.[provider]]?.ownerHost;
		const list = status?.hosts?.[owner]?.next?.[provider];
		if (list === undefined && prefer[provider] !== "room") continue;
		const stands = async (_provider, id) => {
			const keeper = status.hosts[owner].logins?.[id]?.ownerHost;
			if (!status.hosts[keeper] || (keeper !== owner && heldToItsMachine(all))) return { state: "unknown" };
			return loginStands(base, provider, id, { ...asked, cools: prefer[provider] === "room" ? cools : null, check: publishedCheck(status, keeper, more) });
		};
		const got = await nextLogins({ logins, lists: list === undefined ? {} : { [provider]: { logins: list } }, allowed, prefer, providers: [provider], stands });
		Object.assign(moves, got.moved);
		Object.assign(how, got.how);
		looked.push(provider);
	}
	return { how: howAfter({ was, chose: was, how, moved: moves, logins: logins ?? {}, providers: looked }), logins: Object.keys(moves).length === 0 ? logins : { ...logins, ...Object.fromEntries(Object.entries(moves).map(([provider, { to }]) => [provider, to])) } };
}

/** What `elsewhere` asks before it reads a machine's plans: it is live, and has everything else the job asks of its machine. */
export const servesJob = (row, data) => hostAgainstNeeds(row, jobNeeds(data).filter((need) => !need.startsWith("a:"))).serves === true;

/**
 * A wait for a plan's limit, for the login that comes free first: a job none of whose logins has room waits for whichever is first, and says
 * which. Its own where that is the first, or where no end is known. `own`: a job that was put back on its own login names that one, and is
 * only looked at again as soon as the first comes free.
 */
export function waitForFirst(waiting, frees, now, { own = false } = {}) {
	if (waiting?.wait !== "subscription-quota") return waiting;
	const first = Object.values(frees ?? {}).filter((row) => row !== null && row.until > now).sort((a, b) => a.until - b.until)[0];
	const ends = waiting.resetAt ?? waiting.status?.until ?? null;
	if (first === undefined || (Number.isSafeInteger(ends) && ends <= first.until)) return waiting;
	return { ...waiting, ...(own ? { resetAt: ends } : { connection: first.id, resetAt: first.until }), until: Math.min(waiting.until, first.until) };
}
