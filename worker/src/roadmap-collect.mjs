/**
 * A completed roadmap job's plan, `/outbox/roadmap.json`, judged and kept (issue #1254, `INT-ROADMAP-CONTRACT`). Called
 * by the processor on the completed branch only, after the chain and the portfolio plan, with the pickup's decision of
 * which project the job keeps; a policy or infra exit collects nothing, and a retried job never applies what its failed
 * attempt wrote (`CONST-RETRY-INFRA-ONLY`).
 *
 * THE LADDER, each rung a refusal the run record names and nothing of the plan's text: the file is absent
 * (`plan-absent`); the live triggers file no longer flags this job's trigger for this project (`plan-not-roadmap`); the
 * file is too large or not a regular file (`plan-oversize`, `plan-not-regular-file`); the project or its roadmap is
 * gone or off (`roadmap-no-project`, `roadmap-off`); the plan does not judge (`plan-invalid`, with its field and rule);
 * it is stale or too soon (`plan-stale`, `plan-too-soon`); another write holds the store (`plan-busy`).
 *
 * WHAT IT KEEPS: in advise mode the whole plan as the project's proposal, which a person applies; in keep and drive mode
 * what applies alone (`applyRoadmapPlan`), written over the roadmap it read (a lost compare is `plan-stale`), and what
 * needs a person (into or out of Now, a drop, the goals) as the proposal's requests. Every outcome is the project's
 * `last`. Never throws: a fault inside is `plan-collect-error`, logged with no text.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { readOutboxFile } from "./outbox-plan.mjs";
import { ROADMAP_PLAN_MAX_BYTES, applyRoadmapPlan, mirrorReported, parseRoadmapPlan, positionsOf, roadmapId, roadmapRefusal } from "./roadmap-plan.mjs";
import { driveCandidate, servedMembersOf } from "./roadmap-drive.mjs";
import { personsNow } from "./roadmap-store.mjs";
import { ROADMAP_UPDATE_REASONS } from "./run-history.mjs";

export const ROADMAP_FILE = "roadmap.json";
/** Every reason a refusal may carry: the run record's own list, so the two never drift. */
export const ROADMAP_COLLECT_REASONS = ROADMAP_UPDATE_REASONS;

/** A read that may have missed open items: a repository not read, or a read cut at a bound. */
const INCOMPLETE_STATES = new Set(["unread", "skipped", "no-reader"]);
export function readIsIncomplete(read) {
	return read?.cut === true || (read?.repos ?? []).some((r) => INCOMPLETE_STATES.has(r.state) || r.cut === true);
}

/**
 * What `roadmap:<p>:items` keeps of a read (`INT-ROADMAP-STATE`): when, whether it was cut, each repository's state, and
 * each item's facts. No title, no author and no text, as the snapshot holds none: the Roadmap page marks an item closed,
 * blocked or a draft by them, and a person's change is judged against them (`itemsToJudge`, as the collector's is).
 */
export function roadmapFactsOf(read, at) {
	const links = (list) => (Array.isArray(list) ? list.filter((ref) => typeof ref === "string") : []);
	return {
		at: new Date(at).toISOString(),
		cut: read?.cut === true,
		repos: (read?.repos ?? []).map((r) => ({ member: r.member, state: r.state, ...(r.cut === true && { cut: true }) })),
		items: (Array.isArray(read?.items) ? read.items : []).map((i) => ({
			ref: i.ref,
			member: typeof i.member === "string" ? i.member : null,
			kind: i.kind,
			draft: i.draft === true,
			updatedAt: Number.isFinite(i.updatedAt) ? i.updatedAt : null,
			blockedBy: links(i.blockedBy),
			blocks: links(i.blocks),
			parent: typeof i.parent === "string" ? i.parent : null,
			children: links(i.children),
			closes: links(i.closes),
		})),
	};
}

/** Keep a read's facts for the Roadmap page; a store that does not answer leaves the last ones, and says so in the log. */
export async function keepRoadmapFacts(store, project, read, at, log = () => {}) {
	try {
		await store.setItems(project, roadmapFactsOf(read, at));
	} catch (error) {
		log("roadmap_facts_unwritten", { project, code: typeof error?.code === "string" ? error.code : "error" });
	}
}

/**
 * The open items an update is judged against. A complete read is the truth: an item on the roadmap it does not hold was
 * closed. An incomplete one is not (`INT-ROADMAP-ITEMS`: unread, never empty), so every item the stored roadmap holds
 * and the read missed is kept as still open, where it is, rather than dropped from Now or from its pin.
 */
export function itemsToJudge(read, current) {
	const items = Array.isArray(read?.items) ? read.items : [];
	if (!readIsIncomplete(read) || !current) return items;
	const seen = new Set(items.map((i) => i.ref));
	const kept = [...positionsOf(current).keys()].filter((ref) => !seen.has(ref)).map((ref) => ({ ref, kind: null, unread: true, blockedBy: [], blocks: [], parent: null, children: [], closes: [] }));
	return [...items, ...kept];
}

/**
 * The collector. `store` the roadmap store, `projects()` the live parsed projects.json, `readItems(members)`
 * `readRoadmapItems` over the host's readers (read again here: an item closed since the snapshot is no longer one a plan
 * may place), `checkRoadmapFlag(job)` the live file's project for this job (triggers-file.mjs).
 */
export function makeCollectRoadmap({ store, projects = () => [], readItems, checkRoadmapFlag = async () => null, driveStore = null, driveTriggers = () => [], busyRefs = async () => new Set(), driveStarter = null, fs = nodeFs, log = () => {}, now = () => Date.now() }) {
	return async function collectRoadmap({ job, prepared, project }) {
		if (typeof project !== "string") return null;
		const jobId = job?.id ?? null;
		const at = now();
		// `keptAt` is when an update was last kept (applied or proposed): the too-soon gap counts from it, and a refusal in
		// between carries it over rather than resetting the gap.
		let keptAt = null;
		// The forge mirror the update says it wrote (or failed to): kept in `last` whatever the update's own outcome, since the
		// flow wrote it before the judge ran. An update that says nothing of it keeps the last one's, as `keptAt` is kept.
		let mirror = null;
		let lastRead;
		const done = async (outcome, reason, extra = {}) => {
			log("roadmap_collected", { jobId, project, outcome, reason });
			try {
				const before = lastRead !== undefined ? lastRead : await store.last(project).then((l) => (l && !l.corrupt ? l : null)).catch(() => null);
				const kept = outcome === "applied" || outcome === "proposed" ? new Date(at).toISOString() : (keptAt ?? before?.keptAt ?? null);
				// A report with no ref (a write that failed before the issue existed) keeps the ref the last one had, so the flow
				// writes that issue again rather than opening a second.
				const prior = before?.mirror && typeof before.mirror === "object" ? before.mirror : null;
				const mirrorKept = mirror ? { ref: mirror.ref ?? prior?.ref ?? null, outcome: mirror.outcome } : prior;
				await store.setLast(project, { at: new Date(at).toISOString(), outcome, reason, jobId, ...(typeof kept === "string" && { keptAt: kept }), ...(mirrorKept !== null && { mirror: mirrorKept }) });
			} catch {
				log("roadmap_last_unwritten", { jobId, project });
			}
			return { project, outcome, reason, ...extra };
		};
		async function journalDrive({ project: p, entry, roadmap, id, read, settings }) {
			try {
				const drives = driveTriggers(p);
				const busy = await Promise.resolve(busyRefs(p)).catch(() => null);
				// What someone's say-so put in Now or pinned there, off the record just kept: an item only the flow put there waits.
				const [record, pins] = await Promise.all([store.current(p), store.pins(p)]);
				const said = busy === null ? { would: null, reason: "queue-unread" } : driveCandidate({ roadmap, facts: read, busy, nowLimit: settings.nowLimit, servedMembers: servedMembersOf(drives, entry.members), persons: personsNow(record, pins ?? {}) });
				// Drive's real starts (roadmap-drive-start.mjs): a claim whose item left Now goes, then the item drive would
				// start is started when every check holds again. Off, stopped or refused, the journal row says so.
				let started = null;
				if (driveStarter) {
					await driveStarter.release(p, roadmap);
					if (said.would !== null) started = await driveStarter.start({ project: p, would: said.would, facts: read });
				}
				// Stamped when the queues were read, not when the collection began: a start between the two is compared with
				// the row before it, never with one whose busy set already holds the person's own issue.
				await driveStore.journal(p, { at: new Date(now()).toISOString(), jobId, roadmap: id, would: said.would, reason: said.reason, ...(started !== null && { start: started.outcome, ...(typeof started.jobId === "string" && { startedJob: started.jobId }) }) });
			} catch (error) {
				log("roadmap_drive_unjournaled", { jobId, project: p, code: typeof error?.code === "string" ? error.code : "error" });
			}
		}
		try {
			const path = typeof prepared?.outboxDir === "string" ? join(prepared.outboxDir, ROADMAP_FILE) : null;
			if (path === null || !fs.existsSync(path)) return await done("refused", "plan-absent");
			if ((await Promise.resolve(checkRoadmapFlag(job)).catch(() => null)) !== project) return { project, outcome: "refused", reason: "plan-not-roadmap" };
			let text;
			try {
				text = readOutboxFile(fs, path, ROADMAP_PLAN_MAX_BYTES);
			} catch (error) {
				return await done("refused", typeof error?.reason === "string" ? error.reason : "plan-unreadable");
			}
			const entry = (projects() ?? []).find((p) => p.id === project);
			if (!entry) return await done("refused", "roadmap-no-project");
			const settings = entry.roadmap;
			if (!settings || settings.mode === "off") return await done("refused", "roadmap-off");
			const [stored, last, pins] = await Promise.all([store.current(project), store.last(project), store.pins(project)]);
			lastRead = last && !last.corrupt ? last : null;
			if (!last?.corrupt && typeof last?.keptAt === "string") keptAt = last.keptAt;
			const mirrorRef = !last?.corrupt && typeof last?.mirror?.ref === "string" ? last.mirror.ref : null;
			if (stored?.corrupt) return await done("refused", "roadmap-unreadable");
			const current = stored?.roadmap ?? null;
			// What the update says of its mirror, read before the judge: kept whatever the judge decides, and never an item.
			mirror = mirrorReported(text, { current, pins });
			const notItems = new Set([mirrorRef, mirror?.ref].filter((ref) => typeof ref === "string"));
			const raw = await readItems(entry.members);
			const read = { ...raw, items: (Array.isArray(raw?.items) ? raw.items : []).filter((i) => !notItems.has(i.ref)) };
			await keepRoadmapFacts(store, project, read, at, log);
			const items = itemsToJudge(read, current);
			const parsed = parseRoadmapPlan(text, { project, items, current, pins });
			if (!parsed.ok) return await done("refused", parsed.reason, { field: parsed.field, rule: parsed.rule });
			const ladder = roadmapRefusal({ plan: parsed.plan, current, lastAt: Date.parse(keptAt ?? ""), now: at });
			if (ladder !== null) return await done("refused", ladder.reason);
			const mode = settings.mode === "advise" ? "advise" : "keep";
			const applied = applyRoadmapPlan({ plan: parsed.plan, current, items, pins, settings: { mode, alone: settings.alone, movesPerUpdate: settings.movesPerUpdate } });
			const counts = { applied: applied.changes.filter((c) => c.outcome === "applied").length, clamped: applied.clamped, requests: applied.requests.length };
			if (mode === "advise") {
				const kept = await store.setProposal(project, { basis: current ? roadmapId(current) : null, roadmap: parsed.plan.roadmap, goalsProposal: parsed.plan.goalsProposal, changes: applied.changes, at: new Date(at).toISOString(), jobId });
				if (kept?.outcome === "busy") return await done("refused", "plan-busy");
				return await done("proposed", null, { proposed: applied.changes.length, requests: applied.requests.length });
			}
			// The log row names each change and its outcome (references, lanes and kinds, never a reason), for the tab's What changed.
			const changed = applied.changes.slice(0, 40).map(({ ref, from, to, kind, outcome }) => ({ ref, from, to, kind, outcome }));
			const write = await store.write(project, { roadmap: applied.roadmap, expectedId: stored?.id ?? null, writer: { kind: "roadmap-job", jobId }, row: { outcome: "applied", ...counts, changes: changed }, now: at });
			if (write.outcome === "stale") return await done("refused", "plan-stale");
			if (write.outcome === "busy") return await done("refused", "plan-busy");
			// This update's requests replace the last one's; an update that asks nothing clears them, since the flow that asked
			// them no longer does, judged on a newer roadmap.
			const settled = applied.requests.length > 0 ? await store.setProposal(project, { basis: write.id, roadmap: null, requests: applied.requests, changes: applied.changes.filter((c) => c.outcome === "request"), at: new Date(at).toISOString(), jobId }) : await store.clearProposal(project);
			// A person's edit held the lock: the roadmap is kept, and the requests wait for the next update.
			if (settled?.outcome === "busy") log("roadmap_proposal_busy", { jobId, project });
			// Drive mode's shadow: what drive would start on the roadmap just kept, journaled; nothing starts here.
			if (settings.mode === "drive" && driveStore) await journalDrive({ project, entry, roadmap: applied.roadmap, id: write.id, read, settings });
			return await done("applied", null, { id: write.id, ...counts });
		} catch (error) {
			log("roadmap_collect_failed", { jobId, project, code: typeof error?.code === "string" ? error.code : "error" });
			return { project, outcome: "refused", reason: "plan-collect-error" };
		}
	};
}
