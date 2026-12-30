/**
 * What the worker's start hands the pickup for a job's logins (issue #1605): the parts of login-source.mjs, login-place.mjs and
 * login-pins.mjs over this process's own stores. Here rather than in start.mjs, which has enough of its own.
 *
 * `sourceOf(data)` is the run a job goes on with, whose logins it keeps, asked of the store that says so and never of the job:
 *   - a recovery: the run it recovers;
 *   - a run after an approval: the run that asked;
 *   - a run after an answer, in a new conversation or the old one: the run whose question it was. Not one after an answer about main, which nothing asked
 *     but the worker: a new round;
 *   - a reply to a conversation that waits: the run that parked it (`parked`, looked at again once the workspace is there).
 * null for new work: a follow-up, a re-run, a chained job, a fork.
 */
import { QUEUE_KEY, queueKey } from "./bullmq-internals.mjs";
import { carriedQuestion } from "./cancel-state.mjs";
import { ROUTE_FRESH_MS } from "./capabilities.mjs";
import { writeLoginPin } from "./login-pins.mjs";
import { loginsAllowed } from "./login-limits.mjs";
import { makeLoginPlace, makeOnlyLoginHere } from "./login-place.mjs";
import { nameNowOf } from "./machine-journal.mjs";
import { effectiveJobOf } from "./effective-job.mjs";
import { makeNextLogins, modelsAsked, publishedCheck, servesJob } from "./login-next.mjs";
import { isNewWork, makeLoginSource, makeSettleLogins, pinOfSource, wholeLogins } from "./login-source.mjs";
import { builtinModel } from "./model-catalog.mjs";
import { resolveModelPool } from "./model-pools.mjs";
import { readModelCooldown } from "./model-cooldowns.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { goesOnFrom } from "./question-record.mjs";
import { identityForModelSelection, modelSelectionKey, readModelSelection } from "./model-selection-state.mjs";
import { hostQueueName } from "./queue.mjs";
import { readSubscriptionStatus } from "./subscription-status.mjs";
import { projectOf } from "./projects.mjs";
import { makeFindLogins } from "./triggers-file.mjs";

export function makeSourceOf({ approvals = () => null, questions = null, readParkedInfo = () => null }) {
	return async function sourceOf(job) {
		const data = job.data ?? {};
		if (typeof data.recoveryOf === "string" && data.recoveryOf !== "") return { runId: data.recoveryOf };
		if (data.approvalRequestId !== undefined) {
			const context = await approvals()?.modelSelectionContext?.({ ...data, id: job.id });
			// Refused: the approval gate ends this job by its own name before it starts anything, so nothing is decided here.
			return context?.newer ? { newer: true } : context?.sourceRunId ? { runId: context.sourceRunId } : null;
		}
		if (questions !== null) {
			const asked = await carriedQuestion(questions, data, job.id, { queuedAt: job.timestamp });
			if (asked.refused === "question-newer") return { newer: true };
			const from = goesOnFrom(asked.record);
			if (from !== null) return { runId: from };
			// An answer about main (issue #1581): a new round, on what its automation says now.
			if (asked.record) return null;
		}
		if (data.parkedReply !== true && data.resume !== true) return null;
		const parked = readParkedInfo({ ...data, id: job.id });
		return parked ? { ...parked, parked: true } : null;
	};
}

/** How long one login's plan may take to answer while the next one is looked for: its adapter's own bound, and no more. */
const USAGE_READ_MS = 15_000;

/** The check of another machine for a job, from what it publishes and by the rules it runs itself; null where it cannot take the job. */
export function makeElsewhere({ redis, readFleet = async () => null, reserveGranted, creditMarked, now = Date.now, lookup = builtinModel }) {
	return async function elsewhere(job, host) {
		const fleet = await Promise.resolve().then(readFleet).catch(() => null);
		const row = fleet?.unreachable ? undefined : (fleet?.hosts ?? []).find((one) => one?.name === host && Number(one.staleMs) <= ROUTE_FRESH_MS);
		if (row === undefined || !servesJob(row, job.data)) return null;
		const status = await readSubscriptionStatus(redis, [host]).catch(() => null);
		if (status === null || !status.hosts?.[host]) return null;
		return publishedCheck(status, host, { now, lookup, reserveGranted, creditMarked });
	};
}

/**
 * The lists of next logins of `machine`, `{ provider: [id] }`, as its file says them now: this host's own, another one's from what it
 * publishes. None where that machine says nothing: it has no connections file, is away, or has another name now. Null where what
 * it says, or Valkey, cannot be read.
 */
export function makeListsOf({ redis, host, auth }) {
	const ids = (lists) => Object.fromEntries(Object.entries(lists ?? {}).map(([provider, list]) => [provider, list.logins]));
	return async function listsOf(machine) {
		if (machine === host || machine === null) return ids(await auth.next?.());
		const said = (await readSubscriptionStatus(redis, [machine]).catch(() => null))?.hosts?.[machine] ?? null;
		return said === null ? null : said.next ?? {};
	};
}

/** A host with no connections file: it has no login and no default, and a job one was chosen for does not run here on a key. */
export const NO_LOGINS = Object.freeze({ defaults: async () => null, kept: async () => [], ownerOf: async () => null, next: async () => ({}) });

export function makeLoginDeps({ redis, host, auth = NO_LOGINS, triggersPath, projects, approvals, questions, readParkedInfo, readFleet, runtime = null, reserveGranted, creditMarked, now = Date.now, log = () => {} }) {
	const findLogins = makeFindLogins({ triggersPath, log });
	const loginSource = makeLoginSource({
		redis, projects, now, host,
		listsOf: makeListsOf({ redis, host, auth }),
		findLogins,
		sourceOf: makeSourceOf({ approvals, questions, readParkedInfo }),
		defaults: () => auth.defaults(),
	});
	const keeps = async (provider, id) => (await auth.ownerOf(provider, id)) === host;
	const write = (job, source, more) => writeLoginPin(redis, pinOfSource(job, source, host, more));
	return {
		loginSource,
		loginGroups: findLogins.groups,
		loginPlace: makeLoginPlace({ host, now, readFleet, nameNow: (name) => nameNowOf(redis, name, { inUse: async (one) => Number(await redis.exists(queueKey(hostQueueName(one), QUEUE_KEY.meta))) > 0 }), ownerOf: auth.ownerOf, keeps }),
		onlyLoginHere: makeOnlyLoginHere({ host, loginSource, keeps, readFleet }),
		writeLoginPin: (job, source) => write(job, source),
		/**
		 * Issue #1778: whether new work may still run on `logins`, by the files as they are now. False where one of them is no login it may use, or
		 * the choice was refused since. `source` is what was decided: an automation that was edited or deleted meanwhile says no more than it said then. A wait, or a file nobody can read for a moment, changes nothing that was decided from the one before.
		 */
		loginsStillAllowed: async (job, logins, { project = null, source = null } = {}) => {
			const now_ = await loginSource(job, { project, was: source });
			// A job whose container never ran says its own login here, which need not be the one it was just prepared on: that one is judged too.
			if (now_.newer || now_.wait || (now_.pinned && !isNewWork(now_))) return true;
			return now_.refused === undefined && loginsAllowed(now_.allowed, logins);
		},
		nextLogins: runtime === null || typeof auth.next !== "function" ? null : makeNextLogins({
			keeps, ownerOf: auth.ownerOf, lists: () => auth.next(), check: (job) => runtime.check(job), log,
			readUsage: async (id) => (await runtime.usage(id, { signal: AbortSignal.timeout(USAGE_READ_MS) }).catch(() => null))?.kind === "observation",
			elsewhere: makeElsewhere({ redis, readFleet, reserveGranted, creditMarked, now }),
			cools: async (refs, id) => (await Promise.all(refs.map((ref) => readModelCooldown(redis, ref, { now, login: id })))).every((row) => row !== null),
			giveUp: async (job, providers) => {
				const id = identityForModelSelection(job, { queueName: job.queueName });
				const drew = job.data?.modelSelection === undefined || id === null ? null : await readModelSelection(redis, id);
				if (typeof drew?.ref === "string" && providers.includes(splitModelEntry(drew.ref)?.provider)) await redis.del(modelSelectionKey(id));
			},
			write: (job, source) => write(job, { ...source, logins: wholeLogins(source.logins) }, { moved: source.moved }),
		}),
		settleLogins: makeSettleLogins({ redis, loginsOf: loginSource, host }),
	};
}

/**
 * Whether the run of a task on a folder, that no machine took yet, finds its login on this one (issues #1605, #1474): `(fields, jobId)`, its
 * job as it would be queued. A run goes on its machine's own queue and stays there, so on a machine that has the folder and not the login it
 * would wait for ever. The run that goes on with an answer is held to the logins of the run that asked, new work to its project's choice.
 * Only the placing is judged: what the pickup refuses or waits for by a name of its own is true here, so that it says it.
 */
export function makeFolderLoginHere({ loginSource, loginPlace, getSettings = () => ({}), allowedModels = null, readModelRoles = () => ({}), readModelPools = () => ({}), projects = () => [] }) {
	return async function folderLoginHere(fields, jobId, { queuedAt }) {
		const project = projectOf(fields, projects());
		const source = await loginSource({ id: jobId, data: fields, timestamp: queuedAt }, { project });
		if (!source?.logins) return true;
		// Issue #1683: the shared pool it names, as it stands. One that nobody has is the pickup's to refuse.
		const pooled = resolveModelPool(fields, readModelPools(), project);
		if (pooled.refused) return true;
		const { mains } = modelsAsked(effectiveJobOf(pooled.data, (await getSettings()) ?? {}, allowedModels), { modelRoles: readModelRoles(), project });
		const [only, ...others] = [...mains.keys()];
		const asks = others.length === 0 ? { provider: only } : { modelSelection: { candidates: [...mains.values()].flat() } };
		return (await loginPlace(asks, source)).wait !== true;
	};
}

/**
 * `{ provider, id }` of every login this host keeps, for its capability row: ids alone, and none where its file cannot be read, so
 * no work is sent to a host that could not run it. `look()` answers what was last read and reads again for the next beat.
 */
export function makeKeptLogins(auth = NO_LOGINS) {
	let kept = [];
	const read = async () => { try { kept = await auth.kept(); } catch { kept = []; } };
	return { read, look: () => { void read(); return kept; } };
}
