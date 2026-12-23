/**
 * The worker's wiring of a machine's own disk (issue #1422): what is asked of the deployment for the planner, the guard and
 * the jobs a machine lost (`disk-plan.mjs`, `disk-guard.mjs`, `host-outage.mjs`), in one place beside `start.mjs`.
 *
 * WHAT A PLAN NEEDS TO KNOW, each read whole or not at all: the triggers file (every entry and resident, one switched off
 * included), the manifests of every kept sandbox, the jobs in line on this machine's queues and the ones that wait for it
 * to be well, the open questions, and the tasks that are not over. One that is missing, does not read or is half read means
 * that no image goes: a folder that is not there may be a disk that is not mounted. The one exception is a triggers file
 * this worker started without. What another deployment on the same Docker names is asked of that Docker (`exchange`).
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { makeCutShort, makeDiskDocker, makeDockerExec } from "./disk-docker.mjs";
import { DISK_HELD_TTL_S, DISK_TTL_S, diskHeldKey, diskKey, makeDiskGuard, parseDiskHeld, treeBytes } from "./disk-guard.mjs";
import { readImagePlan } from "./disk-plan.mjs";
import { hostRetryKey, parseLost } from "./host-lost.mjs";
import { makeHostOutage } from "./host-outage.mjs";
import { IMAGE_RECORD_FILE, forgetImages, readImageRecord } from "./image-record.mjs";
import { NEW_TASK_SETTLED } from "./new-task.mjs";
import { isSandboxTombstone, readRetained, sandboxDeadline } from "./sandbox-store.mjs";
import { parseTriggersDocument } from "./triggers.mjs";
import { VALKEY_VOLUME } from "./valkey-auth.mjs";

/** More jobs in line than this are not read through: then which images they name is not known. */
export const QUEUED_READ_MAX = 1000;
/** A run kept less long than this always stays: its question, its follow-up or a person may still be on its way. */
export const SANDBOX_YOUNG_MS = 10 * 60_000;
const USAGE_BUDGET_MS = 10_000;
/** How often the jobs this machine lost are looked at. */
const LOST_TURN_MS = 30_000;
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * The kept runs of `sandboxDir`: `[{ name, manifest, whole }]`, `whole` false for one whose manifest is missing or does not
 * read; null where the folder, which the worker makes as it starts, is not there or could not be read for a moment.
 */
export function keptRuns(sandboxDir, { fs = nodeFs } = {}) {
	let names;
	try {
		names = fs.readdirSync(sandboxDir);
	} catch {
		return null;
	}
	const out = [];
	for (const name of names) {
		if (isSandboxTombstone(name)) continue;
		const read = readRetained(fs, join(sandboxDir, name));
		if (read.transient) return null;
		const manifest = object(read.manifest) ? read.manifest : null;
		if (manifest === null) try { if (!fs.lstatSync(join(sandboxDir, name)).isDirectory()) continue; } catch (error) { if (error?.code === "ENOENT") continue; return null; }
		out.push({ name, manifest, whole: manifest !== null });
	}
	return out;
}

/** The open questions' records, or null where not every one was read by this build. */
async function openQuestions(store) {
	const open = await store.openIds(1000);
	if (!open?.ok || open.total > open.ids.length) return null;
	const got = open.ids.length === 0 ? { ok: true, records: new Map() } : await store.readMany(open.ids);
	if (!got?.ok || [...got.records.values()].some((r) => r?.newer === true)) return null;
	return [...got.records.values()].filter((r) => r !== null);
}

/** Whether a kept run's folder is one of `runs`' own: the run's, one of its attempts' or a recovery's of it. */
export const isRunOf = (name, runs) => runs.some((id) => name === id || name.startsWith(`${id}.`));

/**
 * `(name, manifest) => boolean`, whether a kept run must stay: a question of its run is open, or it is only just kept.
 * Throws where the open questions are not read.
 */
export async function sandboxHoldsNow({ questions, now }) {
	const open = await openQuestions(questions);
	if (open === null) throw new Error("the open questions could not be read");
	const runs = [...new Set(open.flatMap((r) => [r.askedRunId, ...(r.runs ?? [])]).filter((id) => typeof id === "string" && id !== ""))];
	return (name, manifest) => {
		const id = typeof manifest?.jobId === "string" ? manifest.jobId : name;
		const age = now() - Date.parse(manifest?.createdAt ?? "");
		return isRunOf(name, runs) || isRunOf(id, runs) || (Number.isFinite(age) && age < SANDBOX_YOUNG_MS);
	};
}

/** What names an image now (`namedImages`' parts), or `{ unread }` with the part that did not read. */
export async function readReferences({ jobImage, triggersPath, sandboxDir, queues, questions, lostJobs = async () => [], folderTasks = null, newTasks = null, fs = nodeFs }) {
	let doc = { triggers: [], residents: {} };
	if (triggersPath) {
		// Missing too, always: its disk may be mounted later than the worker starts.
		try { doc = parseTriggersDocument(fs.readFileSync(triggersPath, "utf8"), triggersPath); } catch { return { unread: "triggers" }; }
	}
	const kept = sandboxDir ? keptRuns(sandboxDir, { fs }) : [];
	if (kept === null || kept.some((r) => !r.whole)) return { unread: "sandboxes" };
	const queued = [];
	try {
		for (const queue of queues) {
			const jobs = await queue.getJobs(["waiting", "prioritized", "delayed", "paused", "active"], 0, QUEUED_READ_MAX);
			if (jobs.length > QUEUED_READ_MAX) return { unread: "queue" };
			for (const job of jobs) queued.push({ id: String(job?.id ?? ""), image: job?.data?.image });
		}
		for (const job of await lostJobs()) queued.push({ id: String(job?.id ?? ""), image: job?.data?.image });
	} catch {
		return { unread: "queue" };
	}
	const open = await openQuestions(questions).catch(() => null);
	if (open === null) return { unread: "questions" };
	// A task a person made with an image of its own, until it is over: its next run may not be in line yet.
	const asked = [];
	try {
		for (const { item, task } of (await folderTasks?.rows()) ?? []) {
			if (task === null) return { unread: "tasks" };
			if (!task.closed) asked.push({ id: item, image: task.options?.image });
		}
		for (const { id, ask } of (await newTasks?.rows()) ?? []) {
			if (ask === null) return { unread: "tasks" };
			if (!NEW_TASK_SETTLED.includes(ask.state)) asked.push({ id, image: ask.options?.image });
		}
	} catch {
		return { unread: "tasks" };
	}
	return {
		jobImage, triggers: doc.triggers, residents: doc.residents ?? {}, queued,
		sandboxes: kept.map((r) => ({ jobId: r.name, image: r.manifest?.image })),
		questions: open.map((r) => ({ id: r.id, image: r.continueJob?.image })),
		tasks: asked,
	};
}

/** The split a person reads: what each use takes, and what of it may go. A part not read is null, never 0. */
export async function readUsageNow({ plan, docker, cacheHours, sandboxDir, retentionHours, runDirs, holds, clock = () => performance.now(), fs = nodeFs }) {
	const until = clock() + USAGE_BUDGET_MS;
	const total = (rows) => (rows.some((n) => n === null) ? null : rows.reduce((a, b) => a + b, 0));
	const kept = sandboxDir ? keptRuns(sandboxDir, { fs }) : [];
	const rows = [];
	for (const run of kept ?? []) rows.push({ ...run, bytes: await treeBytes(join(sandboxDir, run.name), { until, clock }) });
	let may = null;
	try {
		const held = await holds();
		may = total(rows.filter((r) => !held(r.name, r.manifest) && !(r.manifest && sandboxDeadline(r.manifest, retentionHours).source === "pin")).map((r) => r.bytes));
	} catch { /* the open questions: what may go is not known */ }
	const files = [];
	for (const dir of runDirs) files.push(await treeBytes(dir, { until: clock() + USAGE_BUDGET_MS, clock }));
	const used = docker ? await docker.usage({ keepHours: cacheHours, valkeyVolume: VALKEY_VOLUME }) : null;
	const unique = (list) => list.reduce((n, r) => n + (used.unique[r.id] ?? 0), 0);
	const ours = used && plan ? unique([...plan.remove, ...plan.keep.filter((r) => r.reason !== "not-marked")]) : null;
	return [
		...(docker ? [{ id: "build-cache", bytes: used?.cache ?? null, removable: used?.cacheOld ?? null }] : []),
		{ id: "sandboxes", bytes: kept === null ? null : total(rows.map((r) => r.bytes)), removable: kept === null ? null : may },
		...(docker ? [{ id: "job-images", bytes: ours, removable: used && plan ? unique(plan.remove) : null }] : []),
		{ id: "run-files", bytes: total(files), removable: null },
		...(docker ? [{ id: "valkey", bytes: used?.valkey ?? null, removable: 0 }, { id: "docker-other", bytes: ours === null ? null : Math.max(0, used.images - ours) + Math.max(0, used.volumes - (used.valkey ?? 0)) + used.containers, removable: 0 }] : []),
	];
}

/**
 * Who this worker is among the deployments on one Docker: `list` for its folder, whose image list its workers share, and
 * `by` for itself. By the folder's path and file number, never by the machine's name, which a laptop changes by itself.
 */
export function deploymentOf(dir, worker, { fs = nodeFs } = {}) {
	const digest = (...parts) => createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
	const list = digest(fs.realpathSync(dir), String(fs.statSync(dir).ino));
	return { list, by: digest(list, worker) };
}

export function makeDiskKeeping({
	config, redis, deployDir, triggersPath, queues, queueOf, questions, folderTasks = null, newTasks = null, backends, containerGone = backends.containerGone, podmanRoot = null, dockerEnv,
	reapSandboxes, reapRunFiles, supervisor, activity, notice, tell, giveUp, afterRetry, log, now = () => Date.now(),
	// Seams, for the lab and the tests: the CLI runner (its daemon's address with it) and the guard's own.
	exec = makeDockerExec({ env: dockerEnv }), execPodman = makeDockerExec({ bin: "podman" }), guardSeams = {}, fs = nodeFs,
}) {
	const host = config.workerName;
	const settings = { low: config.diskLowPercent, critical: config.diskCriticalPercent, lowGb: config.diskLowGb, criticalGb: config.diskCriticalGb, cacheHours: config.buildCacheKeepHours };
	const docker = config.backends.includes("local") ? makeDiskDocker({ exec, image: config.jobImage, now }) : null;
	const lostJobs = async () => {
		const rows = Object.values(await redis.hgetall(hostRetryKey(host))).map(parseLost).filter(Boolean);
		return (await Promise.all(rows.map((r) => queueOf(r.queue).getJob(r.id)))).filter(Boolean);
	};
	const record = () => readImageRecord(deployDir);
	const references = () => readReferences({ jobImage: config.jobImage, triggersPath, sandboxDir: config.sandboxDir, queues, questions, lostJobs, folderTasks, newTasks });
	const readPlan = docker ? () => readImagePlan({ docker, record, references, deployment: deploymentOf(deployDir, config.workerNameDeclared ? host : "", { fs }) }) : null;
	// What this deployment uses is said on its Docker by every plan (`exchange`). So one is made as a file changes that says what
	// it uses: the triggers, the projects, and the image list, which `up` and `doctor --fix` write after a pull.
	const stampNow = () => [triggersPath, config.projectsFile, join(deployDir, IMAGE_RECORD_FILE)].map((path) => {
		try { const s = nodeFs.statSync(path); return `${s.mtimeMs}:${s.size}:${s.ino}`; } catch { return ""; }
	}).join("|");
	let claimed = readPlan ? stampNow() : null;
	async function claimAgain() {
		const at = readPlan ? stampNow() : null;
		if (at === claimed) return;
		const plan = await readPlan().catch(() => ({ unread: "docker" }));
		// Not said yet where the daemon did not take it; a file that does not read says it again once it does.
		if (!["docker", "deployments"].includes(plan.unread)) claimed = at;
	}
	const holds = () => sandboxHoldsNow({ questions, now });
	const goneOf = (name, venue, options) => containerGone(name, { backend: venue }, options);
	const outage = makeHostOutage({
		redis, host, now, log, tell, giveUp, afterRetry, queueOf,
		// Docker is asked itself. Podman has no such question here: what cannot say whether a container is there does not answer.
		answers: async (venue, name) => (venue === "local" ? (docker ? docker.answers() : true) : name === null || (await goneOf(name, venue)) !== null),
		diskFull: () => guard.full(),
		containerOf: (job) => {
			const venue = job.data?.backend ?? config.defaultBackend;
			try { return { name: backends.containerName({ ...job.data, id: job.id }), venue }; } catch { return null; }
		},
		containerGone: goneOf,
		cutShort: makeCutShort({ execOf: (venue) => (venue === "local" ? exec : execPodman), containerGone: goneOf, now }),
	});
	const guard = makeDiskGuard({
		settings, docker, readPlan, log, now, activity, supervisor, notice, reapSandboxes, reapRunFiles,
		paths: [
			{ id: "jobs", path: config.jobsDir }, { id: "sandboxes", path: config.sandboxDir }, { id: "logs", path: config.logsDir }, { id: "artifacts", path: config.artifactsDir }, { id: "checkpoints", path: config.checkpointsDir },
			...(podmanRoot ? [{ id: "podman", path: podmanRoot }] : []),
		].filter((p) => typeof p.path === "string" && p.path !== ""),
		sandboxHolds: holds,
		forget: (gone) => { forgetImages({ dir: deployDir, gone }); },
		readUsage: ({ plan }) => readUsageNow({ plan, docker, cacheHours: settings.cacheHours, sandboxDir: config.sandboxDir, retentionHours: config.sandboxRetentionHours, runDirs: [config.logsDir, config.artifactsDir].filter(Boolean), holds }),
		publish: (row) => redis.set(diskKey(host), JSON.stringify(row), "EX", DISK_TTL_S),
		readHeld: async () => parseDiskHeld(await redis.get(diskHeldKey(host))),
		writeHeld: (row) => redis.set(diskHeldKey(host), JSON.stringify(row), "EX", DISK_HELD_TTL_S),
		afterLook: () => void outage.look(),
		...guardSeams,
	});
	let turn = null, busy = false;
	return {
		guard, outage,
		/** `live()` are the jobs that run in this process, `seenHere(job)` one this worker saw stall itself. */
		start({ live = () => [], seenHere = () => false } = {}) {
			guard.start();
			turn = setInterval(() => {
				if (busy) return;
				busy = true;
				void outage.drain().then(() => outage.stopLost(live(), seenHere)).then(claimAgain).catch(() => {}).finally(() => { busy = false; });
			}, LOST_TURN_MS);
			turn.unref?.();
		},
		async close() {
			clearInterval(turn);
			await guard.close();
		},
		/** The machine's images and which of them are marked, for the adoption list; null where either did not read. */
		async imagesNow() {
			const marks = record(), images = docker ? await docker.images() : null;
			return !marks.ok || images === null ? null : { images, marks: marks.images };
		},
		/** What a person's Clean up would remove, for the host request: `{ images, sandboxes, unread }` (host-operations.mjs). */
		async survey() {
			const plan = readPlan ? await readPlan() : { remove: [], keep: [] };
			let sandboxes = null;
			const kept = config.sandboxDir ? keptRuns(config.sandboxDir) : [];
			try {
				const held = await holds();
				sandboxes = kept === null ? null : kept.filter((r) => !held(r.name, r.manifest) && !(r.manifest && sandboxDeadline(r.manifest, config.sandboxRetentionHours).source === "pin")).map((r) => r.name).sort();
			} catch { /* said as unread below */ }
			const row = guard.record();
			return {
				images: plan.unread ? null : plan.remove, kept: plan.unread ? null : plan.keep, sandboxes, usage: row.usage, volumes: row.volumes,
				unread: [...(plan.unread ? [plan.unread] : []), ...(sandboxes === null ? ["questions"] : [])],
			};
		},
	};
}
