/**
 * Drive's real starts (issue #1254, `CONST-TRIGGER-AUTHOR-GATE` "Roadmap drive exception", `INT-ROADMAP-DRIVE`). After
 * an update a project keeps in drive mode, the item drive would start (roadmap-drive.mjs `driveCandidate`) is started
 * with the drive trigger's job, as that trigger's label applied to the issue would start it, once every check holds again
 * here, read fresh and never cached:
 *   - the project's mode is still drive, its real starts are on (a person's switch, `makeDriveSwitch`), nothing stopped
 *     every project's drive (`roadmap-drive:stop`), and the queue is not paused (the kill switch);
 *   - the trigger is still in the live triggers file, a label trigger opting in to this project, serving the item's
 *     repository;
 *   - the item is open in a fresh read of the forge, an issue, still in Now of the roadmap in force and a person's there
 *     (put there or pinned there by a person, roadmap-store.mjs `personsNow`);
 *   - no start was claimed for it since it entered Now (`roadmap:<p>:drive:claims`, set before the job is queued and
 *     cleared once the item leaves Now).
 * Each start is appended to the roadmap's audit file before the job is queued: a start that cannot be recorded does not
 * happen. The job carries `startedBy: "roadmap-drive"` and `roadmapDrive: { project, roadmap }`, its delivery id is the
 * project's, the item's and the claim's (`roadmap-drive-<p>-<n>-<seq>`), so one claim queues one job, and the item gets
 * a note saying drive started it. Anything that fails or cannot be read starts nothing, with a closed reason.
 */
import { DRIVE_STOP_KEY, driveRealKey, servedItem, servedMembersOf } from "./roadmap-drive.mjs";
import { labelDeferredStart } from "./deferred-start.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { personsNow } from "./roadmap-store.mjs";

export const DRIVE_STARTED_BY = "roadmap-drive";
export const driveClaimsKey = (p) => `roadmap:${p}:drive:claims`;
export const driveSeqKey = (p) => `roadmap:${p}:drive:seq`;
export const DRIVE_START_OUTCOMES = Object.freeze(["started", "off", "stopped", "paused", "no-trigger", "not-open", "not-in-now", "not-a-persons", "claimed", "unrecorded", "unread", "refused"]);

/**
 * The trigger's `run` fields a label job carries, under the names `enqueueForgeJob` takes: receiver/src/trigger-groups.mjs's
 * label rule, less what drive refuses beside it (`command`, `mayMerge`, `replicas`) and what is no job field
 * (`repository`, which names the Azure repository). Held equal to the rule's keys by a receiver test.
 */
export const DRIVE_RUN_FIELDS = Object.freeze(["flow", "packages", "image", "backend", "excludeTools", "excludeExtensions", "excludeExtensionTools", "mcp", "privateEndpoints", "provider", "model", "maxTurns", "models", "fallbackModels", "modelSelection", "auxiliaryModels", "maxCostUsd", "maxSubscriptionUsd", "idleTimeoutMinutes", "stallTimeoutMinutes", "maxMinutes", "skillsDir", "instructions", "resume", "awaitInput", "gates", "gateTimeout", "gateBudgetRaiseUsd", "progress", "statusComment", "recover", "steer", "secrets", "secretFiles", "secretsProfile", "waitFor"]);
/** Switches a label job carries only when armed (the receiver's `=== true` rule), so an unarmed job's data is unchanged. */
const ARMED_ONLY = ["awaitInput", "progress", "statusComment", "recover", "steer"];
/** Each forge's label event, as the receiver names it on the job (`trigger.event`). */
const LABEL_EVENT = Object.freeze({ github: "issues", gitlab: "issue", forgejo: "issues", azure: "workitem.updated" });

/** A label trigger's run fields as a label job carries them (the receiver's build: absent stays absent). */
export function driveRunFields(run) {
	const out = {};
	for (const key of DRIVE_RUN_FIELDS) if (run?.[key] !== undefined) out[key] = run[key];
	for (const key of ARMED_ONLY) if (out[key] !== true) delete out[key];
	if (out.gates === undefined) {
		delete out.gateTimeout;
		delete out.gateBudgetRaiseUsd;
	}
	return out;
}

/**
 * Where an item is, as a forge job names it: `{ kind, repo, projectId?, azure? }`, or null. `member` the item's member
 * label (`github:acme/web`), `ref` its reference, `trigger` the drive trigger (an Azure work item takes its repository
 * from it), `projectIdOf(path)` GitLab's numeric project id for a path.
 */
export async function driveScopeOf({ member, ref, trigger, projectIdOf = async () => null }) {
	const m = memberRepo(member);
	if (!m) return null;
	if (m.kind === "azure") {
		const project = /^azure:([^/#!]+)#/.exec(ref)?.[1];
		const repository = trigger?.run?.repository ?? m.repo.split("/").at(-1);
		return project && repository ? { kind: "azure", repo: `${project}/${repository}`, azure: { project, repository } } : null;
	}
	if (m.kind === "gitlab") {
		const projectId = await projectIdOf(m.repo);
		return Number.isSafeInteger(projectId) ? { kind: "gitlab", repo: m.repo, projectId } : null;
	}
	return { kind: m.kind, repo: m.repo };
}

/** The job drive queues: the label job of `trigger` (its index `index`) on the item, with drive's provenance. */
export function driveJobFields({ trigger, index, scope, number, item, project, roadmapId, deliveryId }) {
	const deferredStart = labelDeferredStart(item.labels, { any: trigger.on?.any, all: trigger.on?.all, none: trigger.on?.none });
	return {
		repo: scope.repo,
		...(scope.projectId !== undefined && { projectId: scope.projectId }),
		...(scope.azure !== undefined && { azure: scope.azure }),
		target: { type: "issue", number, title: item.title, body: item.body },
		...driveRunFields(trigger.run),
		...(deferredStart !== undefined && { deferredStart }),
		trigger: { event: LABEL_EVENT[scope.kind], action: DRIVE_STARTED_BY, deliveryId, sender: {}, matched: { index, type: "label" } },
		startedBy: DRIVE_STARTED_BY,
		roadmapDrive: { project, roadmap: roadmapId },
	};
}

/**
 * The starter. `redis` (`get`, `hgetall`, `hsetnx`, `hdel`, `incr`), `store` the roadmap store, `projects()` the live
 * parsed projects.json, `driveTriggers(project)` the live file's drive triggers, `readItem(scope, number)` the item as the
 * forge has it now (`{ state, title, body, labels }`), `projectIdOf(path)` GitLab's, `enqueue(kind, fields)` the forge
 * job (`enqueueForgeJob`), `queuePaused()`, `audit` the roadmap audit file, `note(scope, number, text)` the item's note.
 * `start({ project, would, facts })` answers `{ outcome, reason?, jobId?, ref? }`. Never throws.
 */
export function makeDriveStarter({ redis, store, projects = () => [], driveTriggers = () => [], readItem, projectIdOf, enqueue, queuePaused = async () => false, audit, note = async () => {}, now = () => Date.now(), log = () => {} }) {
	const parse = (text) => {
		try {
			const v = JSON.parse(text);
			return v && typeof v === "object" ? v : null;
		} catch {
			return null;
		}
	};
	const says = (outcome, extra = {}) => ({ outcome, ...extra });
	return {
		/** Every claim of an item no longer in Now goes: the item's next entry into Now may start once more. */
		async release(project, roadmap) {
			try {
				const now = new Set(Array.isArray(roadmap?.lanes?.now) ? roadmap.lanes.now : []);
				const claims = (await redis.hgetall(driveClaimsKey(project))) ?? {};
				const gone = Object.keys(claims).filter((ref) => !now.has(ref));
				if (gone.length > 0) await redis.hdel(driveClaimsKey(project), ...gone);
			} catch (error) {
				log("roadmap_drive_claims_unreleased", { project, code: typeof error?.code === "string" ? error.code : "error" });
			}
		},
		async start({ project, would, facts }) {
			try {
				if (typeof would !== "string") return says("refused", { reason: "nothing-to-start" });
				const entry = (projects() ?? []).find((p) => p?.id === project);
				if (entry?.roadmap?.mode !== "drive") return says("off", { reason: "mode" });
				const [real, stopped] = await Promise.all([redis.get(driveRealKey(project)), redis.get(DRIVE_STOP_KEY)]);
				if (parse(real)?.on !== true) return says("off");
				if (stopped !== null && stopped !== undefined) return says("stopped");
				if (await queuePaused()) return says("paused");
				const fact = (Array.isArray(facts?.items) ? facts.items : []).find((i) => i.ref === would);
				if (!fact || fact.kind !== "issue") return says("not-open", { ref: would });
				const drives = driveTriggers(project);
				const serving = drives.find((d) => servedItem(fact, servedMembersOf([d], entry.members)));
				if (!serving) return says("no-trigger", { ref: would });
				const number = Number(/[#]([1-9][0-9]{0,9})$/.exec(would)?.[1]);
				const scope = await driveScopeOf({ member: fact.member, ref: would, trigger: serving.trigger, projectIdOf });
				if (!scope || !Number.isSafeInteger(number)) return says("unread", { ref: would });
				const item = await readItem(scope, number);
				if (item?.state !== "open") return says("not-open", { ref: would });
				const [current, pins] = await Promise.all([store.current(project), store.pins(project)]);
				if (!current || current.corrupt || !Array.isArray(current.roadmap?.lanes?.now) || !current.roadmap.lanes.now.includes(would)) return says("not-in-now", { ref: would });
				if (!personsNow(current, pins ?? {}).has(would)) return says("not-a-persons", { ref: would });
				const seq = Number(await redis.incr(driveSeqKey(project)));
				const deliveryId = `roadmap-drive-${project}-${number}-${seq}`;
				if (Number(await redis.hsetnx(driveClaimsKey(project), would, deliveryId)) !== 1) return says("claimed", { ref: would });
				const at = new Date(now()).toISOString();
				try {
					audit.append({ at, project, outcome: "drive-start", ref: would, deliveryId, roadmap: current.id, trigger: serving.index, writer: { kind: DRIVE_STARTED_BY } });
				} catch {
					await redis.hdel(driveClaimsKey(project), would);
					return says("unrecorded", { ref: would });
				}
				const fields = driveJobFields({ trigger: serving.trigger, index: serving.index, scope, number, item, project, roadmapId: current.id, deliveryId });
				let queued;
				try {
					queued = await enqueue(scope.kind, fields);
				} catch (error) {
					// Not queued: the claim goes, so the next update may start it, and the audit file says the start did not happen.
					await redis.hdel(driveClaimsKey(project), would);
					try {
						audit.append({ at: new Date(now()).toISOString(), project, outcome: "drive-start-failed", ref: would, deliveryId, writer: { kind: DRIVE_STARTED_BY } });
					} catch {}
					log("roadmap_drive_unqueued", { project, code: typeof error?.code === "string" ? error.code : "error" });
					return says("unread", { ref: would });
				}
				const jobId = typeof queued?.jobId === "string" ? queued.jobId : null;
				log("roadmap_drive_started", { project, jobId });
				await Promise.resolve(note(scope, number, `pi-dispatch's roadmap drive started a run on this issue: it is in Now of project ${project}'s roadmap, and drive's real starts are on for that project. A person put it there; drive starts nothing else.`)).catch(() => log("roadmap_drive_note_failed", { project }));
				return says("started", { ref: would, jobId });
			} catch (error) {
				log("roadmap_drive_start_failed", { project, code: typeof error?.code === "string" ? error.code : "error" });
				return says("unread");
			}
		},
	};
}
