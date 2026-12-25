/**
 * The worker's measurer of health targets (issue #1316, `REQ-HEALTH-TARGETS`, `DES-WATCH-DETERMINISTIC-PRODUCER`). Every
 * minute it looks at the health sources of the live triggers file; each target is measured once an interval over all workers,
 * taken by a claim in Valkey, at its source's own offset so sources that share an interval do not all read a forge at once. The
 * worker that takes one keeps the answer (`health-state.mjs`) and hands what is off to the one admission every watch
 * finding goes through (`watch-ingest.mjs`), so the rule's caps, window and cooldown hold and the runtime does the rest.
 * The repair record (`health-repair.mjs`) is asked at every look and not only after a measurement: an issue is opened, worked on
 * and labelled again between two of them.
 *
 * It costs no model call and no token, and writes nothing on a forge: the issue is the publisher's (`watch-issue.mjs`).
 *
 * AN UNKNOWN IS ACTIVITY ON THE TARGET'S ISSUE. The kept state is written first and the issue's activity noted after it, so the
 * publisher, which reads both just before it closes one, sees at least one of the two.
 *
 * A HOST THAT CANNOT RUN A TARGET'S PROBE, because it does not declare it or because no script is where it says, waits two minutes
 * and then takes that target only where no host that can is alive. Such a host says so in Valkey every minute, also in the middle of a
 * turn, so however long it is busy, the target is left to it. Where none can, the target is `probe-unknown` rather than unmeasured,
 * which is what a person can act on. The source's other targets wait for nobody.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readForgeTarget } from "./health-reads.mjs";
import { nextHealthState } from "./health-state.mjs";
import { parseTriggersDocument } from "./triggers.mjs";
import { ingestWatchFinding } from "./watch-ingest.mjs";
import { HEALTH_SEVERITY, healthRepo, isHealthSource, matchesWatchFinding, watchFingerprint } from "./watch-contract.mjs";
import { keepWatchIssueQuiet } from "./watch-issue.mjs";

export const HEALTH_TICK_MS = 60_000;
/** How many targets of one source are measured at once. */
export const HEALTH_AT_ONCE = 4;
/** How long one turn may go on starting measurements; a target not reached by then is left to the next look, or another worker's. */
export const HEALTH_TURN_MS = 5 * 60_000;
/** How long a host that cannot run a target's probe waits before it asks whether one that can is alive: one may be starting. */
export const HEALTH_PROBE_GRACE_MS = 2 * 60_000;

const sha = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** The turn a moment falls in: whole intervals since the source's own offset, which its name alone decides. */
export function healthSlot(source, intervalMinutes, now) {
	const interval = intervalMinutes * 60_000;
	return Math.floor((now - (Number.parseInt(sha(source).slice(0, 8), 16) % interval)) / interval);
}

/** What an off target says to its rules: its id, its value and its limit, and nothing else. */
export function healthFinding(target, state, now) {
	const at = new Date(now).toISOString();
	return {
		fields: { target: target.id, value: `${state.atLeast ? ">=" : ""}${state.value}`, bound: target.max !== undefined ? `max ${target.max}` : `min ${target.min}` },
		severity: HEALTH_SEVERITY, count: 1, firstSeen: at, lastSeen: at, samples: [],
	};
}

/**
 * `makeHealthMeasurer(...)` -> `{ tick, start, close }`. `store` is `makeHealthStore`, `watchStore` the watch store,
 * `enqueue` a held finding's queue job, `requestFor(kind, repo)` a request that may only read that repository, `probes`
 * and `runProbe` this host's, `projects()` the live projects, `repair` the repair record or null.
 */
export function makeHealthMeasurer({ redis, store, watchStore, enqueue, triggersPath, readFile = readFileSync, projects, requestFor, probes = {}, runProbe, repair = null, now = Date.now, log = () => {}, readTarget = readForgeTarget, setInterval: every = globalThis.setInterval, clearInterval: stop = globalThis.clearInterval }) {
	const closing = new AbortController();
	const seen = new Set();
	let waiting = new Map();
	/** The targets whose probe this host can run, as the last file it read has them: `[source, declared, id]`. */
	let able = [];
	// A mark that is not written is written a minute later; where Valkey is away nobody takes a target either.
	const sayAble = () => store.markAble(able).catch(() => {});
	const canRun = runProbe?.has ?? ((name) => Object.hasOwn(probes, name));
	let running = null;
	let timer = null;
	let unread = false;

	async function measure(target, source, declared, requests) {
		if (target.measure === "probe") return runProbe(target.probe, { project: declared.project, target: target.id, signal: closing.signal });
		const project = projects().find((p) => p.id === declared.project);
		if (!project?.members.includes(target.repo)) return { unknown: "not-in-project" };
		try {
			const { kind, repo } = healthRepo(target.repo);
			if (!requests.has(target.repo)) requests.set(target.repo, Promise.resolve().then(() => requestFor(kind, repo)));
			return await readTarget(target, { request: await requests.get(target.repo), now: now() });
		} catch (error) {
			log("health_read_failed", { source, target: target.id, status: Number.isSafeInteger(error?.status) ? error.status : null });
			return { unknown: "forge-unreadable" };
		}
	}

	/** What the rules on this source do with one target's new state. */
	async function tell(target, state, source, doc, slot) {
		const finding = healthFinding(target, state, now());
		if (state.state === "off") {
			await ingestWatchFinding({ cfg: { watchSources: doc.watchSources, watchTriggers: doc.triggers.filter((t) => t.on.type === "watch") }, store: watchStore, enqueue, source, finding, delivery: sha(["health", source, target, slot]), log: (event, fields) => log(event, fields), signature: "measured" });
			return;
		}
		for (const rule of doc.triggers) {
			if (rule.on.type !== "watch" || rule.on.source !== source || !rule.run.issue || !matchesWatchFinding(rule.on, finding)) continue;
			const issue = { target: rule.run.issue, source, ruleId: rule.on.id, fingerprint: watchFingerprint(source, rule.on, finding) };
			if (state.state === "unknown") await watchStore.noteIssueActivity(issue);
			else await keepWatchIssueQuiet(redis, { ...issue, health: target.id }, { now });
		}
	}

	/** Whether this host may take the target now: at once where it can measure it, else only where no host that can is alive. */
	async function mayTake(source, declared, target, slot, still) {
		if (target.measure !== "probe" || canRun(target.probe)) return true;
		const id = sha([source, declared, target.id, slot]);
		still.set(id, waiting.get(id) ?? now());
		return now() - still.get(id) >= HEALTH_PROBE_GRACE_MS && !(await store.isAble(source, declared, target.id));
	}

	async function turn(source, declared, doc, still) {
		const { intervalMinutes, targets } = declared.health;
		const requests = new Map();
		const until = now() + HEALTH_TURN_MS;
		const queue = [...targets];
		let taken = 0;
		let failed = null;
		const lane = async () => {
			for (let target = queue.shift(); target !== undefined; target = queue.shift()) {
				if (closing.signal.aborted || now() > until) return;
				const slot = healthSlot(source, intervalMinutes, now());
				try {
					if (!(await mayTake(source, declared, target, slot, still))) continue;
					if (!(await store.claim(source, declared, target.id, slot))) continue;
				} catch (error) {
					// Valkey does not answer: said once for the source, and the other lanes stop too.
					failed = error;
					queue.length = 0;
					return;
				}
				taken += 1;
				const measured = await measure(target, source, declared, requests);
				// A worker that stops learned nothing of the target, and its next look or another host's says what is so.
				if (closing.signal.aborted || measured.aborted) return;
				try {
					const prev = (await store.read(source)).get(target.id) ?? null;
					const state = nextHealthState(prev, target, measured, { now: now(), intervalMinutes });
					await store.write(source, target.id, state);
					if (prev?.state !== state.state || (prev?.reason ?? null) !== (state.reason ?? null)) log("health_target", { source, target: target.id, state: state.state, ...(state.reason && { reason: state.reason }) });
					await tell(target, state, source, doc, slot);
				} catch (error) {
					log("health_target_unsaved", { source, target: target.id, code: typeof error?.code === "string" ? error.code : "error" });
				}
			}
		};
		await Promise.all(Array.from({ length: Math.min(HEALTH_AT_ONCE, targets.length) }, lane));
		if (failed !== null) throw failed;
		if (taken > 0 && !closing.signal.aborted) await store.prune(source, targets.map((t) => t.id));
	}

	async function look() {
		let doc;
		try {
			doc = parseTriggersDocument(readFile(triggersPath, "utf8"), triggersPath);
			unread = false;
		} catch (error) {
			// A file that does not load says nothing of its targets: nothing is measured, and the gap keeps their issues open.
			if (!unread) log("health_triggers_unread", { newer: error?.newer === true });
			unread = true;
			able = [];
			return;
		}
		const sources = Object.entries(doc.watchSources ?? {}).filter(([, declared]) => isHealthSource(declared));
		const names = new Set(sources.map(([source]) => source));
		for (const source of [...seen].filter((name) => !names.has(name))) {
			await store.drop(source);
			seen.delete(source);
		}
		able = sources.flatMap(([source, declared]) => declared.health.targets.filter((t) => t.measure === "probe" && canRun(t.probe)).map((t) => [source, declared, t.id]));
		await sayAble();
		// What waits for another host now; an interval that ended, or a target that went, is not carried along.
		const still = new Map();
		for (const [source, declared] of sources) {
			if (closing.signal.aborted) return;
			seen.add(source);
			try {
				await turn(source, declared, doc, still);
			} catch (error) {
				log("health_source_failed", { source, code: typeof error?.code === "string" ? error.code : "error" });
			}
		}
		waiting = still;
		if (repair === null) return;
		const once = {};
		for (const project of new Set(sources.map(([, declared]) => declared.project))) {
			if (closing.signal.aborted) return;
			await repair.record(project, once);
		}
	}

	/** One look, never two at once: a look that is still going is the one that answers. */
	const tick = () => {
		if (closing.signal.aborted) return Promise.resolve();
		if (running !== null) void sayAble();
		running ??= look().catch((error) => log("health_look_failed", { code: typeof error?.code === "string" ? error.code : "error" })).finally(() => { running = null; });
		return running;
	};
	return {
		tick,
		start() {
			timer = every(() => void tick(), HEALTH_TICK_MS);
			timer?.unref?.();
			void tick();
			return this;
		},
		/** Stops at once: a probe is ended with what it started, and a read still out is not waited for and writes nothing. */
		close() {
			if (timer !== null) stop(timer);
			closing.abort();
		},
	};
}
