/**
 * Which logins one pickup runs its job on (issue #1605, `REQ-WORK-LOGINS`): the one place it is decided, from this worker's own files
 * and its own record, never from the job's data. In this order, and the first that has an answer has the whole of it:
 *
 *   1. THE RUN IT ALREADY IS, or goes on with (login-pins.mjs). A later attempt has its own pin; a recovery, a run after an answer
 *      or an approval and a reply to a parked conversation have the pin of the run they go on with (`sourceOf`). No choice, no
 *      default and no list of next logins is asked then. One exception: a pin the list of next logins wrote, of a job that never had
 *      a container, stands only while everything it was made of does (`movedOf`). And a pin of new work of which none ran (`fresh`) stands
 *      only while the work may use its logins, and is written again with each limit that was set since. An automation, or a parent, that is gone by then
 *      says nothing more: what the pin says stands (`was`), but where an automation of the file holds its work to logins, since that may be the job's.
 *   2. THE CHOICE, for work that never started: the automation's `run.logins`, then its project's `logins`, provider by provider,
 *      then this host's defaults. For a chained child what its parent's choice was, since its own data names no automation. With it
 *      which logins the work is held to (`onlyLogins`, issue #1778, login-limits.mjs): `allowed`, which every move of the job keeps to.
 *
 * NOT FOUND IS NOT "NOTHING CHOSEN". Every doubt has an answer with a name, and none of them is the default:
 *   - `{ refused: "login-automation-changed" }`: the automation is gone or is no longer the job's, and it may have chosen;
 *   - `{ refused: "login-not-allowed" }`: the login it would start on is not one its project or automation lets it use;
 *   - `{ refused: "login-group-unknown" }`: it is held to a group of logins that nobody has;
 *   - `{ refused: "login-project-unknown" }`: a council of a project this file does not hold;
 *   - `{ refused: "login-pin-missing" }`: this run was started on a login and the record of which is gone or damaged;
 *   - `{ wait: "login-choice" }`: the triggers file was never read here, or is not here while the job says its automation chose;
 *   - `{ newer: true }`: a newer pi-dispatch wrote the pin.
 * A read of Valkey that fails is thrown, for the pickup's own retry: nothing was spent.
 */
import { loginsAskedOf } from "./login-choice.mjs";
import { choiceBy, chooseLogins, loginAllowed, loginsAllowed, onlyLoginsAskedOf } from "./login-limits.mjs";
import { LOGIN_PIN_FINISHED_TTL_MS, LOGIN_PIN_TTL_MS, readLoginPin, writeLoginPin } from "./login-pins.mjs";
import { agentJobGoesOn } from "./model-agents.mjs";
import { subscriptionRoutes } from "./model-ref.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";

/** Whether a queued job says that its automation, or the run that chained it, had a word on its logins. */
const saysLogins = (data) => loginsAskedOf(data) !== null || onlyLoginsAskedOf(data) !== null;

/** The answers that say only that nobody can tell what an automation or a parent says NOW: no reason to stop work that has a login already. */
const GONE_SINCE = Object.freeze(["login-automation-changed", "login-pin-missing"]);

/** A council's job, its reference or what it resolved to (council-runtime.mjs `isCouncil`, whose module runs councils). */
const isCouncil = (data) => data.kind === "council" || data.council !== undefined;

/**
 * `findLogins(data)` triggers-file.mjs `makeFindLogins`; `projects()` this host's projects as last read; `sourceOf(job)` the
 * run this one goes on with, `{ runId, at }` with when it ended where known, or null (login-runs.mjs); `defaults()` this host's default
 * logins, null where it has no connections file.
 *
 * Answers `{ logins, why, chosen, pinned, from }`: `logins` for `withLogins` (a provider to an id, or to null where the pin says an
 * API key paid), null for nothing to say; `why` who chose each; `chosen` what a child of this job inherits; `pinned` whether a run
 * decided it; `own` where that is this very job, `from` the other run it is, `parked` where a conversation says so, `host` the machine
 * that wrote it, `moved` what the list of next logins took it from while no container was asked for. `payers` what is decided of who
 * pays at each login, its plan or its credit (issue #1606): nothing for new work, and for a run that goes on what that run used, which
 * is the plan for every provider where its pin does not say or a release before pins ran it. `ran` that a container of this very job was
 * asked for on a credit and may have used its tools. `goesOnWith` in place of
 * `sourceOf`, null for new work, for a job whose conversation is known now (`makeSettleLogins`): its own pin is not asked then.
 *
 * `groups()` this host's groups of logins as last read, null where its file was not (`findLogins.groups`). `allowed` in the answer is each provider the work is held to
 * some logins of, in their order: also a pin's, for what this job chains. `prefer` "room" for each whose group takes the login with the most room, which
 * login-next.mjs asks, and `how` why it is on that login and on no other of the list.
 *
 * `was`, where this job was decided already and is asked again before its container: that answer.
 *
 * `listsOf(host)` the lists of next logins of a machine, `{ provider: [id] }`, none where it says nothing, null where that cannot be read.
 */
export function makeLoginSource({ redis, findLogins, projects = () => [], sourceOf = async () => null, defaults = async () => null, host = null, listsOf = async () => ({}), groups = findLogins.groups ?? (() => ({})), now = Date.now }) {
	/** The pin of `runId`, its three bad answers turned into the pickup's. */
	const pinOf = async (runId, options) => {
		const pin = await readLoginPin(redis, runId, options);
		return pin?.newer ? { newer: true } : pin?.invalid ? { refused: "login-pin-missing" } : pin;
	};
	const held = (pin, more = {}) => ({ logins: { ...pin.logins }, why: { ...pin.why }, chosen: { ...pin.chosen }, allowed: { ...pin.allowed }, prefer: { ...pin.prefer }, how: { ...pin.how }, payers: pin.payers === undefined ? onPlans() : { ...pin.payers }, ...(pin.onPlan === true ? { onPlan: true } : {}), extra: pin.extra ?? [], pinned: true, from: null, host: pin.host, ...more });

	// A connections file the worker refuses whole refuses the job by the file's own reason, as its check would, and costs no attempt.
	return async function loginsOf(job, options) {
		try { return await sourceOfLogins(job, options); } catch (error) {
			if (error?.transient === false && /^auth-policy-[a-z-]+$/.test(error.code ?? "") && error.code !== "auth-policy-unavailable") return { refused: error.code };
			throw error;
		}
	};

	async function sourceOfLogins(job, { project = null, priorRecord = null, goesOnWith, was = null } = {}) {
		const own = goesOnWith === undefined ? await pinOf(job.id, { queuedAt: job.timestamp }) : null;
		if (own?.newer || own?.refused) return own;
		if (own?.moved === null && own.fresh === true) {
			// No container of it ran: it keeps its login while its project and automation allow that one, and else it is new work again.
			const decided = await decide(job, { project, goesOnWith: null, was: own });
			if (decided.newer || decided.refused || decided.wait) return decided;
			const stays = loginsAllowed(decided.allowed, own.logins);
			// The limit is written down, or an automation that is gone at the next look takes it along. The login stays the one the job was given: a limit
			// that is taken away again gives it back.
			if (!sameLimits(decided, own) || JSON.stringify(decided.chosen) !== JSON.stringify(own.chosen)) await writeLoginPin(redis, pinOfSource(job, { ...own, chosen: decided.chosen, allowed: decided.allowed, prefer: decided.prefer }, own.host));
			return stays ? held(own, { own: true, fresh: true, chosen: decided.chosen, allowed: decided.allowed, prefer: decided.prefer }) : decided;
		}
		if (own && own.moved === null) return held(own, { own: true, ran: own.ran === true });
		// The attempt before this one says it ran on a login, and what holds this one to it is gone. One that says no container of this job had begun on it (`loginsIdle`) lost nothing.
		if (own === null && Array.isArray(priorRecord?.logins) && priorRecord.logins.length > 0 && priorRecord.loginsIdle !== true) return { refused: "login-pin-missing" };
		const decided = await decide(job, { project, goesOnWith, was });
		return own === null || decided.newer || decided.refused || decided.wait ? decided : await movedOf(own, decided);
	}

	/**
	 * What becomes of a move to a next login (login-next.mjs) while its job had no container: it is still there to be judged again
	 * (`makeNextLogins`) where the job, asked again, would start on the login it was moved from, and the list of the machine that moved it
	 * still holds both. A job that was put back has its own login in both places. Else the job is what
	 * it is without it, also where that machine says nothing any more (away, retired, renamed): a job that waited for a name nobody has
	 * would wait for ever. Another machine's default is its own, so a move away from a default is compared there by that word alone.
	 */
	async function movedOf(pin, decided) {
		if (decided.pinned || decided.goesOn) return decided;
		const lists = await listsOf(pin.host);
		if (lists === null) return { wait: "login-choice" };
		const stands = Object.entries(pin.moved).every(([provider, { from, why }]) => (lists[provider] ?? []).includes(from) && lists[provider].includes(pin.logins[provider]) && loginAllowed(decided.allowed, provider, pin.logins[provider])
			&& (why === "default" && pin.host !== host ? (decided.why[provider] ?? "default") === "default" : decided.logins?.[provider] === from));
		if (!stands) return decided;
		const over_ = (map, value) => ({ ...map, ...Object.fromEntries(Object.keys(pin.moved).map((provider) => [provider, value(provider)])) });
		// Why it was moved stays with it, on a machine that moves nothing too; `chose` is what the choice itself says, for the one that judges it again.
		const how = { ...decided.how, ...Object.fromEntries(Object.keys(pin.moved).filter((provider) => pin.how[provider] !== undefined).map((provider) => [provider, pin.how[provider]])) };
		return { ...decided, how, chose: decided.how, logins: over_(decided.logins, (provider) => pin.logins[provider]), why: over_(decided.why, (provider) => pin.why[provider] ?? "default"), pinned: true, own: true, host: pin.host, moved: pin.moved };
	}

	async function decide(job, { project, goesOnWith, was = null }) {
		const data = job.data ?? {};
		const source = goesOnWith === undefined ? await sourceOf(job) : goesOnWith;
		if (source?.newer) return { newer: true };
		if (source) {
			const pin = await pinOf(source.runId);
			if (pin?.newer || pin?.refused) return pin;
			if (pin) return held(pin, { from: source.runId, parked: source.parked === true });
			// None there: that run is of a release before this one, and this goes on as it did then. Unless it ended so long ago that a
			// pin would be gone by now, and nobody can tell.
			if (Number.isSafeInteger(source.at) && now() - source.at >= LOGIN_PIN_TTL_MS) return { refused: "login-pin-missing" };
			// Or its own data, a copy of that run's, says a login was chosen for it: only a release that writes one down ran that. A reply is a
			// new delivery, whose data says nothing of the run it answers.
			if (source.parked !== true && saysLogins(data)) return { refused: "login-pin-missing" };
		}

		const said_ = await automationLogins(data, job.timestamp), automation = was !== null && GONE_SINCE.includes(said_.refused) && said_.held !== true ? { logins: was.chosen, allowed: was.allowed, prefer: was.prefer } : said_;
		if (automation.wait || automation.refused || automation.newer) return automation;
		if (project === null && isCouncil(data)) return { refused: "login-project-unknown" };
		const ofProject = project === null ? null : (projects() ?? []).find((row) => row.id === project) ?? null;
		const named = groups();
		// A group is a name in the triggers file. Where that was never read here, nobody can say who is in it.
		if (named === null && [automation, ofProject].some((level) => Object.values(level?.onlyLogins ?? {}).some((only) => only !== true))) return { wait: "login-choice" };
		const said = chooseLogins({ automation, project: ofProject, groups: named ?? {}, now: now() });
		if (said.refused) return { refused: said.refused };
		const { logins: chosen, allowed } = said, { prefer, how } = choiceBy(said.prefer);
		const logins = { ...(await defaults()), ...chosen };
		const why = Object.fromEntries(Object.keys(logins).map((provider) => [provider, said.by[provider] ?? "default"]));
		// A run of a release before this one, gone on with: no list of next logins is asked for it (login-next.mjs).
		return { logins: Object.keys(logins).length === 0 ? null : logins, why, chosen, allowed, prefer, how, payers: source ? onPlans() : {}, pinned: false, from: null, ...(said.turnsAt === undefined ? {} : { turnsAt: said.turnsAt }), ...(source ? { goesOn: true } : {}) };
	}

	async function automationLogins(data, queuedAt) {
		// A chained child carries its parent's work on, on what a person chose for it. Its data names no automation to ask.
		if (typeof data.parentJobId === "string" && data.parentJobId !== "") {
			const parent = await pinOf(data.parentJobId);
			if (parent?.newer || parent?.refused) return parent;
			// Queued as its parent ended. After this long the parent's own is gone, and what was chosen for it cannot be told.
			// Nor where its own data says something was (`loginsAsked`, outbox.mjs), however short ago.
			if (parent === null && (saysLogins(data) || (Number.isSafeInteger(queuedAt) && now() - queuedAt >= LOGIN_PIN_FINISHED_TTL_MS))) return { refused: "login-pin-missing" };
			return { logins: parent?.chosen, allowed: parent?.allowed, prefer: parent?.prefer };
		}
		const found = findLogins(data);
		if (found.unreadable !== undefined) return { wait: "login-choice" };
		if (found.changed === true) return { refused: "login-automation-changed", ...(found.held && { held: true }) };
		return { logins: found.logins, onlyLogins: found.onlyLogins };
	}
}

/**
 * Every provider with logins, to what this run has for it: an id, or null for none, which holds a later attempt to a key where a key
 * paid. `admitted` is the job's own map once it was admitted, which has the same ids and is the one it started on.
 */
export const wholeLogins = (logins, admitted = null) => Object.fromEntries(SUBSCRIPTION_ROUTE_PROVIDERS.map((provider) => [provider, admitted?.[provider] ?? logins?.[provider] ?? null]));

/** Every provider on the plan of its login: a run of which nothing says that a credit paid. */
const onPlans = () => Object.fromEntries(SUBSCRIPTION_ROUTE_PROVIDERS.map((provider) => [provider, "plan"]));

/** What the run record says of a job's logins: the id and who chose it, for each provider it may call that has one. */
export const recordedLoginsOf = (job, { logins, why, how }) => [...new Set(subscriptionRoutes(job).map((ref) => ref.provider))].filter((provider) => typeof logins?.[provider] === "string")
	.map((provider) => ({ provider, id: logins[provider], why: why?.[provider] ?? "default", ...(Object.hasOwn(how ?? {}, provider) ? { how: how[provider] } : {}) }));

/** Whether two answers put a job on the same logins. */
export const sameLogins = (a, b) => JSON.stringify(wholeLogins(a)) === JSON.stringify(wholeLogins(b));
/** And, where both have a login, on the same of its two payers, `b` not on paid extra usage where `a` waits for its plan. */
const samePayers = (a, b) => SUBSCRIPTION_ROUTE_PROVIDERS.every((provider) => (a.logins?.[provider] ?? null) === null || ((a.payers?.[provider] === "credit") === (b.payers?.[provider] === "credit") && !(b.extra?.includes(provider) && heldToPlan(a).includes(provider))));

/** And hold it to the same ones, which what the job chains is held to after it. */
const sameLimits = (a, b) => SUBSCRIPTION_ROUTE_PROVIDERS.every((provider) => JSON.stringify(a.allowed?.[provider]) === JSON.stringify(b.allowed?.[provider]));
/** Whether an answer is of work that goes on with no run and had no container itself. */
export const isNewWork = (source) => source.fresh === true || Boolean(source.moved) || (source.pinned !== true && source.goesOn !== true);

/**
 * Once the workspace is prepared and before anything is spent: the conversation a run resumes is known for certain, and it may not be
 * the one its logins were taken from. A pull request's is known only after its branch was read; one that was parked may turn out too
 * old to resume, and the run starts afresh, which is new work and chooses again. `true` where they were written down anew, as this
 * job's own pin, for it to be taken up again (`LoginsMovedHold`): the login a container starts on is never changed on the way.
 *
 * A job the list of next logins moved, and that resumes any conversation, was moved in error: a run that resumes keeps its login. It
 * goes back to the one of the run that parked, or else to its own, and that is written without `moved`, so nothing moves it again.
 *
 * What pays is settled the same way (issue #1606): `source.payers` is what this attempt was admitted on. A conversation nobody can say
 * the payer of goes on on the plan, and one that is not resumed after all is new work, which asks the plan first.
 *
 * And whether its list is kept to its plans (issue #1869), for a job that goes on with that run: a new request which finds its conversation is not held.
 */
export function makeSettleLogins({ redis, loginsOf, host = null }) {
	return async function settleLogins(job, source, session, { project = null } = {}) {
		const parked = session?.resume === true && session.parkedSource?.todo !== true ? session.parkedSource?.runId ?? null : null;
		// An approval and an answer name the run that asked themselves, whatever the conversation says of itself.
		const back = Boolean(source.moved) && session?.resume === true;
		const unknown = session?.resume === true && parked === null;
		const onCredit = Object.values(source.payers ?? {}).includes("credit");
		if (!back && !(unknown && onCredit && source.own !== true && source.from === null) && (source.own === true || (source.from !== null && source.parked !== true) || parked === source.from || (parked === null && source.parked !== true))) return false;
		const asked = await loginsOf(job, { project, goesOnWith: parked === null ? null : { runId: parked, at: session.parkedSource.at } });
		if (asked.newer || asked.refused || asked.wait) return asked;
		const right = unknown ? { ...asked, payers: onPlans() } : asked;
		if (sameLogins(right.logins, source.logins) && samePayers(right, source) && sameLimits(right, source) && !(right.onPlan === true && source.onPlan !== true && agentJobGoesOn(job.data))) return false;
		await writeLoginPin(redis, pinOfSource(job, { ...right, logins: wholeLogins(right.logins), fresh: isNewWork(right) }, host));
		return true;
	};
}

/** The pin of `job` on what its pickup decided. */
export const pinOfSource = (job, source, host = null, { moved = null } = {}) => ({ runId: job.id, queuedAt: job.timestamp, logins: source.logins, why: source.why ?? {}, chosen: source.chosen ?? {}, allowed: source.allowed ?? {}, prefer: source.prefer ?? {}, how: source.how ?? {}, host, moved, ...(source.payers === undefined || source.payers === null ? {} : { payers: source.payers }), ...(source.onPlan === true ? { onPlan: true } : {}), ...(source.ran === true ? { ran: true } : {}), ...(source.fresh === true ? { fresh: true } : {}), ...(source.extra?.length > 0 ? { extra: source.extra } : {}) });

/**
 * The providers on whose plan a run began, and not on paid extra usage: it waits for that plan (issue #1751). None for new work, for which
 * nothing is decided. `withLogins` holds such a run inside its plan, as it does one on a next login.
 */
export const heldToPlan = (source) => Object.entries(source?.payers ?? {}).filter(([provider, payer]) => payer === "plan" && !source.extra?.includes(provider)).map(([provider]) => provider);

/** The providers whose login a list of next logins chose, by who chose each: what `withLogins` holds inside its plan. */
export const nextOnes = (source) => Object.entries(source?.why ?? {}).filter(([provider, why]) => why === "next" && typeof source.logins?.[provider] === "string").map(([provider]) => provider);
