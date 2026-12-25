/**
 * Going on with the next login (issue #1605, `REQ-WORK-LOGINS`): where a person allowed it, a job whose own login is at its limit
 * runs on the next login of that person's list. The one place that moves a job from one login to another.
 *
 * The list is `next` in the host's connections file (auth-policy.mjs), a person's alone: per provider the logins in order, and the
 * field in which they say they read the plans' terms. Without it nothing here answers anything, and the job waits as it always did.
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
 * draw a pool made on the login a job leaves is given up with it. A job that turns out to resume a conversation goes back too.
 *
 * THE CREDIT that comes with a plan (issue #1606, `REQ-PLAN-CREDIT`) comes after every plan of the list: where none has room, the job's
 * own login's credit, then the others' in the list's order, each of the login that then pays. The job is moved only for a login whose
 * credit would let it start now, and that is written with the move (`credit`), so the machine that has it knows it was no plan it came for.
 *
 * FULL is one thing: the plan's own limit, read and standing (`exhausted`), for every model the job could start on. Not the part of
 * a plan its owner keeps back, not a login that is signed out, and not a reading nobody could make: then the job waits, or ends,
 * by that name. ROOM is asked of each login of the list for itself, its own reserve with it. A login that would only be tried again
 * after an unknown reset has none: one job tries that, on the login it belongs to. Nor has one whose plan is used up and whose owner
 * lets its own work spend past it (`extraUsageCreditMicros`): the list is of plans, and says nothing of that money (`planOnly`).
 *
 * Reads and free usage reads alone; it calls no model.
 */
import { hostAgainstNeeds, jobNeeds } from "./capabilities.mjs";
import { withLogins } from "./job-logins.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { roleEntriesFor, roleRefsOf } from "./model-roles.mjs";
import { makeSubscriptionRuntime, planIsFull } from "./subscription-runtime.mjs";
import { publishedCredits } from "./plan-credit-runtime.mjs";
import { publishedSubscriptions } from "./subscription-status.mjs";

const byProvider = (refs) => {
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

/** The job as one model of it alone, on the login `id`, a next one inside its plan only: what the subscription check judges. */
function onLogin(job, ref, id, next, credit) {
	const { provider, model } = splitModelEntry(ref);
	const { auxiliaryModels: _aux, modelSelection: _pool, fallbackModels: _list, ...rest } = job;
	return withLogins({ ...rest, provider, model, models: [ref] }, { [provider]: id }, { planOnly: next ? [provider] : [], ...(credit ? { payers: {} } : {}) });
}

/**
 * How a login stands for a job: `{ state: "full", until }`, `{ state: "room" }`, `{ state: "unread" }` where its usage is older than
 * a start allows and only its own machine can read it, or `{ state: "unknown" }` for anything else that keeps the job off it. `waits` with
 * it where the login itself says no, by a wait or with only its retest left, and not a reading that failed or a refusal. `check` answers for
 * one model and one login; `readUsage(id)`, where this machine keeps the login, reads the plan once and says whether it could.
 * `next` for a login that would stand in for the job's own. A full one says `credit: true` where the job could start on its credit.
 */
export async function loginStands(job, provider, id, { mains, aux, check, readUsage = null, next = false }) {
	let read = false;
	const credit = creditCouldPay(job, provider, { aux });
	const ask = async (ref) => {
		let answer = await check(onLogin(job, ref, id, next, credit));
		if (answer.ok && answer.managed?.some?.((row) => row.needsUsage)) {
			if (readUsage === null) return { state: "unread" };
			if (read || (await readUsage(id)) !== true) return { state: "unknown" };
			read = true;
			answer = await check(onLogin(job, ref, id, next, credit));
			if (answer.ok && answer.managed.some((row) => row.needsUsage)) return { state: "unknown" };
		}
		if (planIsFull(answer)) return { state: "full", waits: true, until: Number.isSafeInteger(answer.status.until) ? answer.status.until : null };
		const paid = answer.ok === true ? answer.managed?.find?.((row) => row.onCredit === true) : undefined;
		if (paid) return { state: "full", waits: true, until: paid.planUntil ?? null, credit: true };
		if (answer.ok !== true) return { state: "unknown", waits: typeof answer.wait === "string" };
		return !(answer.managed?.length > 0) ? { state: "unknown" } : answer.managed.some((row) => row.trial) ? { state: "unknown", waits: true } : { state: "room" };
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
	return { state: [best, ...others.map((row) => row.state)].reduce((worst, one) => (worst === "unknown" || one === "unknown" ? "unknown" : worst === "unread" || one === "unread" ? "unread" : "room")), ...(waits && { waits }) };
}

/**
 * The logins of `job` after the lists had their say: `{ moved, frees }`. `moved` is `{ provider: { from, to } }`, the first login of the
 * list with room for each provider whose own login is full; `frees`, for a provider none of whose logins has room, the one that
 * comes free first, `{ id, until }`. Where none has room and one's credit would do, that one has `credit: true` in `moved`, unless it is
 * the job's own, which it then stays on, and no wait is said of either. A login that is not on its provider's list keeps its work: the list says which logins stand in for each
 * other. `stands(provider, id, { next })` is `loginStands` for the machine that keeps it. `again` the providers whose list was opened
 * for this job before: for those only room on the own login ends the search, and not that it waits for something else now.
 */
export async function nextLogins({ logins, lists, providers, stands, again = [] }) {
	const moved = {}, frees = {};
	for (const provider of providers) {
		const own = logins?.[provider];
		const list = Object.hasOwn(lists ?? {}, provider) ? lists[provider].logins : [];
		if (typeof own !== "string" || !list.includes(own)) continue;
		const now = await stands(provider, own);
		if (now.state !== "full" && (now.state === "room" || !again.includes(provider))) continue;
		const waits = now.state === "full" ? [{ id: own, until: now.until, credit: now.credit === true }] : [];
		for (const id of list) {
			if (id === own) continue;
			const next = await stands(provider, id, { next: true });
			if (next.state === "room" || next.state === "unread") { moved[provider] = { from: own, to: id }; break; }
			if (next.state === "full") waits.push({ id, until: next.until, credit: next.credit === true });
		}
		const paid = moved[provider] === undefined ? waits.find((row) => row.credit) : undefined;
		if (paid !== undefined && paid.id !== own) moved[provider] = { from: own, to: paid.id, credit: true };
		if (paid !== undefined) frees[provider] = null;
		else if (moved[provider] === undefined) frees[provider] = waits.filter((row) => row.until !== null).sort((a, b) => a.until - b.until).map(({ id, until }) => ({ id, until }))[0] ?? null;
	}
	return { moved, frees };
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
/** Whether `source` is a job's own pin that a list wrote and no container was asked for since. What it says is judged again at each look. */
const isMoved = (source) => source.own === true && Boolean(source.moved);
/** The fields of a job that goes on with a run: a recovery, an approval's answer, a question's and a reply to a parked conversation. */
const GOES_ON = Object.freeze(["recoveryOf", "approvalRequestId", "questionAnswer", "questionContinuation", "parkedReply"]);

/**
 * The pickup's half. `lists()` this host's `next`, `keeps` and `ownerOf` as login-place.mjs has them, `check` the runtime's, `readUsage(id)`
 * true where the plan could be read. `drawn(job)` whether a random pool already took its model, on a login its choice is held to.
 * `elsewhere(job, host)` the check of another machine, from what it published, or null where that cannot be read, it is not
 * there, or it lacks something this job needs. `write(job, source)` writes the decision down. `giveUp(job, providers)` ends the
 * draw a pool made on one of these providers, before the job is on another login of it: nothing started on it.
 *
 * Answers `{ source, frees }`, `source` the one it was given where nothing moves. A read that fails throws, for the pickup's own retry.
 */
export function makeNextLogins({ lists, keeps, ownerOf, check, readUsage, elsewhere = async () => null, drawn = async () => false, giveUp = async () => {}, write, log = () => {} }) {
	/** Whether a job held at its start by the limit of the login `id`, read just then, may be moved at its next pickup, so that one is now. */
	const standsIn = async (job, source, id) => {
		if (!Object.values(source.logins ?? {}).includes(id)) return false;
		if (isMoved(source)) return Object.keys(source.moved).some((provider) => source.logins[provider] === id);
		return mayTakeNext(job, source) && Object.values(await lists().catch(() => ({}))).some((list) => list.logins.includes(id)) && !(await drawn(job));
	};
	/** `source` as decided now, `to` a login for each provider that has one of its list, `credits` the ones it is on for their credit, written down where it differs. */
	const settle = async (job, source, to, credits = []) => {
		const next = { ...source, logins: { ...source.logins }, why: { ...source.why }, pinned: true, own: true, moved: { ...source.moved } };
		for (const [provider, id] of Object.entries(to)) {
			// The word of who chose the own login is kept: a job that is put back has it again.
			const { from, why } = next.moved[provider] ?? { from: source.logins[provider], why: source.why?.[provider] ?? "default" };
			next.moved[provider] = { from, why, ...(credits.includes(provider) && id !== from ? { credit: true } : {}) };
			next.logins[provider] = id;
			next.why[provider] = id === next.moved[provider].from ? next.moved[provider].why : "next";
		}
		const changed = Object.keys(to).filter((provider) => source.logins[provider] !== next.logins[provider]);
		if (changed.length === 0 && Object.keys(to).every((provider) => (source.moved?.[provider]?.credit ?? false) === (next.moved[provider].credit ?? false))) return source;
		// The draw first: without it and with the old login written down, the next look only draws again.
		if (isMoved(source) && changed.length > 0) await giveUp(job, changed);
		await write(job, next);
		for (const provider of changed) log("login_next", { jobId: job.id, provider, from: source.logins[provider], to: next.logins[provider] });
		return next;
	};
	/** `source` with every provider on its own login again. */
	const putBack = (job, source) => settle(job, source, Object.fromEntries(Object.entries(source.moved).map(([provider, { from }]) => [provider, from])));
	const takeNext = async (job, source, { asked, base, ownQueue = false }) => {
		const same = { source, frees: {} };
		const again = isMoved(source);
		if (!again && !mayTakeNext(job, source)) return same;
		if (again) {
			for (const [provider, { from, credit = false }] of Object.entries(source.moved)) {
				if (await keeps(provider, from)) continue;
				const id = source.logins[provider];
				if (id === from || !(await keeps(provider, id))) return same;
				// Its plan turned out full, and only its credit is left: whether another plan has room is the first machine's to say.
				const stands = await loginStands(base, provider, id, { ...asked, check, readUsage, next: true });
				if (stands.waits !== true || (stands.credit === true && credit)) return same;
				return { source: await putBack(job, source), frees: {} };
			}
		}
		const own = again ? Object.fromEntries(Object.entries(source.moved).map(([provider, { from }]) => [provider, from])) : {};
		const logins = { ...source.logins, ...own };
		const all = await lists();
		const every = new Set([...asked.mains.keys(), ...asked.aux.keys()]);
		const providers = [...every].filter((provider) => Object.hasOwn(all ?? {}, provider));
		if (!again && (providers.length === 0 || (await drawn(job)))) return same;
		const checks = new Map();
		const stands = async (provider, id, { next = false } = {}) => {
			if (await keeps(provider, id)) return loginStands(base, provider, id, { ...asked, check, readUsage, next });
			// Only the machine that keeps the job's own login decides, and a job on this machine's own queue is met by no other. A job of
			// more than one provider stays here too: what it has for the other one, a login or a key, is this machine's.
			if (id === logins[provider] || ownQueue || heldToItsMachine(asked)) return { state: "unknown" };
			const host = await ownerOf(provider, id);
			if (host === null) return { state: "unknown" };
			if (!checks.has(host)) checks.set(host, await elsewhere(job, host));
			return checks.get(host) === null ? { state: "unknown" } : loginStands(base, provider, id, { ...asked, check: checks.get(host), next });
		};
		const { moved, frees } = await nextLogins({ logins, lists: all, providers, stands, again: Object.keys(own) });
		return { source: await settle(job, source, { ...own, ...Object.fromEntries(Object.entries(moved).map(([provider, { to }]) => [provider, to])) }, Object.keys(moved).filter((provider) => moved[provider].credit)), frees };
	};
	return Object.assign(takeNext, { stands: standsIn, putBack });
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
 * published, on the list of the machine that keeps the job's login. `logins` where nothing moves or the status does not say.
 */
export async function nextPublished({ logins, status, host, base, asked, ...more }) {
	const known = status?.hosts?.[host]?.logins ?? {};
	const every = [...new Set([...asked.mains.keys(), ...asked.aux.keys()])];
	const moves = {};
	for (const provider of every) {
		const owner = known[logins?.[provider]]?.ownerHost;
		const list = status?.hosts?.[owner]?.next?.[provider];
		if (list === undefined) continue;
		const stands = async (_provider, id, { next = false } = {}) => {
			const keeper = status.hosts[owner].logins?.[id]?.ownerHost;
			if (!status.hosts[keeper] || (keeper !== owner && heldToItsMachine(asked))) return { state: "unknown" };
			return loginStands(base, provider, id, { ...asked, check: publishedCheck(status, keeper, more), next });
		};
		Object.assign(moves, (await nextLogins({ logins, lists: { [provider]: { logins: list } }, providers: [provider], stands })).moved);
	}
	return Object.keys(moves).length === 0 ? logins : { ...logins, ...Object.fromEntries(Object.entries(moves).map(([provider, { to }]) => [provider, to])) };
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
