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
import { ROADMAP_PLAN_MAX_BYTES, applyRoadmapPlan, parseRoadmapPlan, positionsOf, roadmapId, roadmapRefusal } from "./roadmap-plan.mjs";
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
export function makeCollectRoadmap({ store, projects = () => [], readItems, checkRoadmapFlag = async () => null, fs = nodeFs, log = () => {}, now = () => Date.now() }) {
	return async function collectRoadmap({ job, prepared, project }) {
		if (typeof project !== "string") return null;
		const jobId = job?.id ?? null;
		const at = now();
		// `keptAt` is when an update was last kept (applied or proposed): the too-soon gap counts from it, and a refusal in
		// between carries it over rather than resetting the gap.
		let keptAt = null;
		const done = async (outcome, reason, extra = {}) => {
			log("roadmap_collected", { jobId, project, outcome, reason });
			try {
				const kept = outcome === "applied" || outcome === "proposed" ? new Date(at).toISOString() : (keptAt ?? (await store.last(project).catch(() => null))?.keptAt ?? null);
				await store.setLast(project, { at: new Date(at).toISOString(), outcome, reason, jobId, ...(typeof kept === "string" && { keptAt: kept }) });
			} catch {
				log("roadmap_last_unwritten", { jobId, project });
			}
			return { project, outcome, reason, ...extra };
		};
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
			if (!last?.corrupt && typeof last?.keptAt === "string") keptAt = last.keptAt;
			if (stored?.corrupt) return await done("refused", "roadmap-unreadable");
			const current = stored?.roadmap ?? null;
			const items = itemsToJudge(await readItems(entry.members), current);
			const parsed = parseRoadmapPlan(text, { project, items, current });
			if (!parsed.ok) return await done("refused", parsed.reason, { field: parsed.field, rule: parsed.rule });
			const ladder = roadmapRefusal({ plan: parsed.plan, current, lastAt: Date.parse(keptAt ?? ""), now: at });
			if (ladder !== null) return await done("refused", ladder.reason);
			const mode = settings.mode === "advise" ? "advise" : "keep";
			const applied = applyRoadmapPlan({ plan: parsed.plan, current, items, pins, settings: { mode, alone: settings.alone, movesPerUpdate: settings.movesPerUpdate } });
			const counts = { applied: applied.changes.filter((c) => c.outcome === "applied").length, clamped: applied.clamped, requests: applied.requests.length };
			if (mode === "advise") {
				await store.setProposal(project, { basis: current ? roadmapId(current) : null, roadmap: parsed.plan.roadmap, goalsProposal: parsed.plan.goalsProposal, changes: applied.changes, at: new Date(at).toISOString(), jobId });
				return await done("proposed", null, { proposed: applied.changes.length, requests: applied.requests.length });
			}
			const write = await store.write(project, { roadmap: applied.roadmap, expectedId: stored?.id ?? null, writer: { kind: "roadmap-job", jobId }, row: { outcome: "applied", ...counts }, now: at });
			if (write.outcome === "stale") return await done("refused", "plan-stale");
			if (write.outcome === "busy") return await done("refused", "plan-busy");
			if (applied.requests.length > 0) await store.setProposal(project, { basis: write.id, roadmap: null, requests: applied.requests, changes: applied.changes.filter((c) => c.outcome === "request"), at: new Date(at).toISOString(), jobId });
			return await done("applied", null, { id: write.id, ...counts });
		} catch (error) {
			log("roadmap_collect_failed", { jobId, project, code: typeof error?.code === "string" ? error.code : "error" });
			return { project, outcome: "refused", reason: "plan-collect-error" };
		}
	};
}
