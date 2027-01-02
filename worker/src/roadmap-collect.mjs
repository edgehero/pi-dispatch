/**
 * A completed roadmap job's plan, `/outbox/roadmap.json`, judged and kept (issue #1254, `INT-ROADMAP-CONTRACT`). Called
 * by the processor on the completed branch only, after the chain and the portfolio plan, with the pickup's decision of
 * which project the job keeps; a policy or infra exit collects nothing, and a retried job never applies what its failed
 * attempt wrote (`CONST-RETRY-INFRA-ONLY`).
 *
 * THE LADDER, each rung a refusal the run record names and nothing of the plan's text: the file is absent
 * (`plan-absent`); the live triggers file no longer flags this job's trigger for this project (`plan-not-roadmap`); the
 * file is too large or not a regular file (`plan-oversize`, `plan-not-regular-file`); the project or its roadmap is
 * gone or off (`roadmap-no-project`, `roadmap-off`), or no longer names the command that wrote it (`roadmap-command-not-allowed`); the plan does not judge (`plan-invalid`, with its field and rule);
 * it is stale or too soon (`plan-stale`, `plan-too-soon`); another write holds the store (`plan-busy`).
 *
 * WHAT IT KEEPS: in advise mode the whole plan as the project's proposal, which a person applies; in keep and drive mode
 * what applies alone (`applyRoadmapPlan`), written over the roadmap it read (a lost compare is `plan-stale`), and what
 * needs a person (the goals, and each kind of change `alone` does not name) as the proposal's requests. In every mode the decisions its goal waits
 * for (issue #1573), which a person answers and which move nothing: the update's list is the whole list, and an update that names none
 * at all leaves the last one. Every outcome is the project's `last`. Never throws: a fault inside is `plan-collect-error`, logged with no text.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { commandNameOf, roadmapTakesCommand } from "./projects.mjs";
import { readOutboxFile } from "./outbox-plan.mjs";
import { ROADMAP_PLAN_MAX_BYTES, applyRoadmapPlan, mirrorReported, parseRoadmapPlan, positionsOf, roadmapId, roadmapRefusal } from "./roadmap-plan.mjs";
import { DRIVE_MACHINE_WAITS, driveCandidate, servedMembersOf } from "./roadmap-drive.mjs";
import { personsNow } from "./roadmap-store.mjs";
import { ROADMAP_UPDATE_REASONS } from "./run-history.mjs";
import { ROADMAP_DONE_DAYS, ROADMAP_DONE_MAX, ROADMAP_DONE_REASONS, ROADMAP_ITEMS_MAX } from "./roadmap-items.mjs";
import { workLabelsOf } from "./work-record.mjs";

export const ROADMAP_FILE = "roadmap.json";
/** Every reason a refusal may carry: the run record's own list, so the two never drift. */
export const ROADMAP_COLLECT_REASONS = ROADMAP_UPDATE_REASONS;

/** How often the decisions of a kept update are tried while another write holds the roadmap, and how long apart. */
const DECISION_TRIES = 5;
const DECISION_PAUSE_MS = 300;

/** A read that may have missed open items: a repository not read, or a read cut at a bound. */
const INCOMPLETE_STATES = new Set(["unread", "skipped", "no-reader"]);
export function readIsIncomplete(read) {
	return read?.cut === true || (read?.repos ?? []).some((r) => INCOMPLETE_STATES.has(r.state) || r.cut === true);
}

/**
 * What `roadmap:<p>:items` keeps of a read (`INT-ROADMAP-STATE`): when, whether it was cut, each repository's state, and
 * each item's facts. No title, no author and no text, as the snapshot holds none: the Roadmap page marks an item closed,
 * blocked or a draft by them, and a person's change is judged against them (`itemsToJudge`, as the collector's is).
 *
 * Two facts carry over from the facts it replaces (`previous`), so the Timeline can say where a finished item began:
 *   - `entered`, per open item: when the facts first saw it on Now, Next or Later of `roadmap` (the roadmap in force),
 *     epoch ms, kept from the last facts while the item stays open; null while no lane has held it. A facts write comes
 *     at least every half hour while the roadmap is on (the cadence's poll), so it is the lane entry to within that;
 *   - `done`, what was closed in the last `ROADMAP_DONE_DAYS` days (`{ ref, member, kind, createdAt, closedAt, reason,
 *     entered }`, the most recently closed first, at most `ROADMAP_DONE_MAX`): the read's own done items, each with the
 *     `entered` its open item had, and the last facts' done items of a repository whose done read did not answer this
 *     time, while they are still in the window. A repository read again says for itself what is done.
 */
export function roadmapFactsOf(read, at, { previous = null, roadmap = null } = {}) {
	const links = (list) => (Array.isArray(list) ? list.filter((ref) => typeof ref === "string") : []);
	const prior = previous && !previous.corrupt && Array.isArray(previous.items) ? previous : null;
	// What the last facts knew of each item's entry: its open items', and those it held for a repository it could not read.
	const heldBefore = (Array.isArray(prior?.enteredHeld) ? prior.enteredHeld : []).filter((h) => typeof h?.ref === "string" && Number.isFinite(h.entered));
	const memberBefore = new Map([...heldBefore, ...(prior?.items ?? [])].filter((i) => typeof i?.ref === "string").map((i) => [i.ref, typeof i.member === "string" ? i.member : null]));
	const enteredBefore = new Map([...heldBefore.map((h) => [h.ref, h.entered]), ...(prior?.items ?? []).filter((i) => Number.isFinite(i?.entered)).map((i) => [i.ref, i.entered])]);
	const onLanes = new Set(["now", "next", "later"].flatMap((lane) => (Array.isArray(roadmap?.lanes?.[lane]) ? roadmap.lanes[lane] : [])));
	const items = (Array.isArray(read?.items) ? read.items : []).map((i) => ({
		ref: i.ref,
		member: typeof i.member === "string" ? i.member : null,
		kind: i.kind,
		draft: i.draft === true,
		updatedAt: Number.isFinite(i.updatedAt) ? i.updatedAt : null,
		blockedBy: links(i.blockedBy),
		// Issue #1363: links not read whole are kept as such, so a goal's slack is not known rather than counted without one.
		...(i.linksUnread === true && { linksUnread: true }),
		blocks: links(i.blocks),
		parent: typeof i.parent === "string" ? i.parent : null,
		children: links(i.children),
		closes: links(i.closes),
		...(Array.isArray(i.labels) && { labels: workLabelsOf(i.labels) }),
		entered: enteredBefore.get(i.ref) ?? (onLanes.has(i.ref) ? at : null),
	}));
	// An item this read did not see because its repository went unread or was cut keeps its entry for the next read, so one
	// slow repository never restarts every lane entry it holds; a repository read in full that no longer lists an item ends it.
	const seenNow = new Set(items.map((i) => i.ref));
	const fullyRead = new Set((read?.repos ?? []).filter((r) => r.state === "read" && r.cut !== true).map((r) => r.member));
	const enteredHeld = read?.cut === true || (read?.repos ?? []).length === 0 ? [...enteredBefore] : [...enteredBefore].filter(([ref]) => !fullyRead.has(memberBefore.get(ref)));
	const held = enteredHeld.filter(([ref]) => !seenNow.has(ref)).slice(0, ROADMAP_ITEMS_MAX).map(([ref, entered]) => ({ ref, member: memberBefore.get(ref) ?? null, entered }));
	return {
		at: new Date(at).toISOString(),
		cut: read?.cut === true,
		repos: (read?.repos ?? []).map((r) => ({ member: r.member, state: r.state, ...(r.cut === true && { cut: true }), ...(r.itemsWhole === true && { itemsWhole: true }), ...(typeof r.done === "string" && { done: r.done }), ...(r.doneCut === true && { doneCut: true }) })),
		items,
		done: doneOf(read, at, prior, enteredBefore, new Set(items.map((i) => i.ref))),
		...(read?.doneCut === true && { doneCut: true }),
		...(held.length > 0 && { enteredHeld: held }),
	};
}

/** The facts' `done` (`roadmapFactsOf`): this read's, then the last facts' of a repository not read again, in the window. */
function doneOf(read, at, prior, enteredBefore, open) {
	const since = at - ROADMAP_DONE_DAYS * 86_400_000;
	const readNow = new Set((read?.repos ?? []).filter((r) => r.done === "read").map((r) => r.member));
	const before = new Map((Array.isArray(prior?.done) ? prior.done : []).filter((d) => typeof d?.ref === "string").map((d) => [d.ref, d]));
	const entry = (d, entered) => ({ ref: d.ref, member: typeof d.member === "string" ? d.member : null, kind: d.kind === "pr" ? "pr" : "issue", createdAt: Number.isFinite(d.createdAt) ? d.createdAt : null, closedAt: d.closedAt, reason: ROADMAP_DONE_REASONS.includes(d.reason) ? d.reason : "closed", entered: Number.isFinite(entered) ? entered : null });
	const out = new Map();
	for (const d of Array.isArray(read?.done) ? read.done : []) {
		if (typeof d?.ref !== "string" || !Number.isFinite(d.closedAt) || d.closedAt < since || open.has(d.ref) || out.has(d.ref)) continue;
		out.set(d.ref, entry(d, enteredBefore.get(d.ref) ?? before.get(d.ref)?.entered));
	}
	for (const d of before.values()) {
		if (out.has(d.ref) || open.has(d.ref) || readNow.has(d.member) || !Number.isFinite(d.closedAt) || d.closedAt < since) continue;
		out.set(d.ref, entry(d, d.entered));
	}
	return [...out.values()].sort((a, b) => b.closedAt - a.closedAt).slice(0, ROADMAP_DONE_MAX);
}

/**
 * Keep a read's facts for the Roadmap page; a store that does not answer leaves the last ones, and says so in the log.
 * `previous` (the facts it replaces) and `roadmap` (the roadmap in force) where the caller already read them, else read
 * here: a read that fails is taken as none, so the facts are still kept, with no carried `entered` or `done`.
 */
export async function keepRoadmapFacts(store, project, read, at, log = () => {}, { previous, roadmap } = {}) {
	try {
		const [prior, current] = await Promise.all([
			previous !== undefined ? previous : Promise.resolve().then(() => store.items(project)).catch(() => null),
			roadmap !== undefined ? roadmap : Promise.resolve().then(() => store.current(project)).then((c) => (c && !c.corrupt ? c.roadmap ?? null : null)).catch(() => null),
		]);
		await store.setItems(project, roadmapFactsOf(read, at, { previous: prior, roadmap: current }));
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
 * may place), `checkRoadmapFlag(job)` the live file's project for this job (triggers-file.mjs). `workingRefs(project)` the items
 * a job is queued or running for, or a question is open on (issue #1363); a caller that gives none leaves it unread. `goalIds(project)` a Set of
 * the ids of its goals (issue #1674): a move is said to be for one of them alone, and for none where they do not read.
 */
export function makeCollectRoadmap({ store, projects = () => [], readItems, checkRoadmapFlag = async () => null, driveStore = null, driveTriggers = () => [], busyRefs = async () => new Set(), workingRefs = async () => null, goalIds = async () => new Set(), driveStarter = null, planNeeds = async () => new Map(), fs = nodeFs, log = () => {}, now = () => Date.now(), pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	return async function collectRoadmap({ job, prepared, project }) {
		if (typeof project !== "string") return null;
		const jobId = job?.id ?? null;
		// Issue #1848: the deployment's command that wrote it, for what the pages say; null for a flow.
		const command = job?.command === undefined ? null : commandNameOf(job.command);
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
				await store.setLast(project, { at: new Date(at).toISOString(), outcome, reason, jobId, ...(command !== null && { command }), ...(typeof kept === "string" && { keptAt: kept }), ...(mirrorKept !== null && { mirror: mirrorKept }) });
			} catch {
				log("roadmap_last_unwritten", { jobId, project });
			}
			return { project, outcome, reason, ...extra };
		};
		// A person's edit may hold the lock for a moment; an update that asks something of a person is worth a few tries.
		async function askDecisions(list) {
			if (list === null) return;
			let outcome = null;
			for (let tries = 0; tries < DECISION_TRIES && (outcome === null || outcome === "busy"); tries += 1) {
				if (tries > 0) await pause(DECISION_PAUSE_MS);
				// The roadmap is kept already: decisions that cannot be written leave the last ones, and say nothing against the update.
				outcome = await store.askDecisions(project, list, { jobId, now: at }).then((got) => got.outcome, () => "error");
			}
			if (outcome !== "applied") log("roadmap_decisions_unkept", { jobId, project, reason: outcome });
		}
		async function journalDrive({ project: p, entry, roadmap, id, read, settings }) {
			try {
				const drives = driveTriggers(p);
				const busy = await Promise.resolve(busyRefs(p)).catch(() => null);
				// What someone's say-so put in Now or pinned there, off the record just kept: an item only the flow put there waits.
				const [record, pins] = await Promise.all([store.current(p), store.pins(p)]);
				// Issue #1310: what each item of a goal's plan needs, which only the plan knows where its issue's text says it.
				const needs = await Promise.resolve(planNeeds(p)).catch(() => null);
				const skip = new Map();
				const candidate = () => (busy === null || needs === null ? { would: null, reason: "queue-unread" } : driveCandidate({ roadmap, facts: read, busy, nowLimit: settings.nowLimit, servedMembers: servedMembersOf(drives, entry.members), persons: personsNow(record, pins ?? {}, settings.alone ?? null), needs, skip }));
				let said = candidate();
				// Drive's real starts (roadmap-drive-start.mjs): a claim whose item left Now goes, then the item drive would
				// start is started when every check holds again. Off, stopped or refused, the journal row says so. Issue #1310:
				// one the starter finds blocked, reading its blockers alone, waits, and the next item of Now is tried. Issue #1321: so
				// does one whose own machine is gone or paused, which the row names, for the next start would hide it.
				let started = null;
				const passed = [];
				if (driveStarter) {
					await driveStarter.release(p);
					for (let tries = 0; said.would !== null && tries < 8; tries += 1) {
						started = await driveStarter.start({ project: p, would: said.would, facts: read });
						const machine = DRIVE_MACHINE_WAITS.includes(started?.outcome);
						if (started?.outcome !== "blocked" && !machine) break;
						if (machine) passed.push({ ref: said.would, start: started.outcome });
						skip.set(said.would, machine ? started.outcome : Array.isArray(started.on) ? started.on : []);
						said = candidate();
					}
				}
				// Stamped when the queues were read, not when the collection began: a start between the two is compared with
				// the row before it, never with one whose busy set already holds the person's own issue.
				await driveStore.journal(p, { at: new Date(now()).toISOString(), jobId, roadmap: id, would: said.would, reason: said.reason, ...(said.waits && { waits: said.waits }), ...(said.check && { check: said.check.slice(0, 8) }), ...(passed.length > 0 && { passed }), ...(started !== null && { start: started.outcome, ...(typeof started.jobId === "string" && { startedJob: started.jobId }) }) });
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
			if (command !== null && !roadmapTakesCommand(settings, job.command)) return await done("refused", "roadmap-command-not-allowed");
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
			const read = { ...raw, items: (Array.isArray(raw?.items) ? raw.items : []).filter((i) => !notItems.has(i.ref)), ...(Array.isArray(raw?.done) && { done: raw.done.filter((i) => !notItems.has(i.ref)) }) };
			await keepRoadmapFacts(store, project, read, at, log, { roadmap: current });
			const items = itemsToJudge(read, current);
			const parsed = parseRoadmapPlan(text, { project, items, current, pins, now: at });
			if (!parsed.ok) return await done("refused", parsed.reason, { field: parsed.field, rule: parsed.rule });
			const ladder = roadmapRefusal({ plan: parsed.plan, current, lastAt: Date.parse(keptAt ?? ""), now: at });
			if (ladder !== null) return await done("refused", ladder.reason);
			const mode = settings.mode === "advise" ? "advise" : "keep";
			// Issue #1363: an update that may take an item out of Now or drop one is told what is being worked, read as late as it
			// can be; unread is null, and then neither is done alone. With both switches off nothing is read.
			const mayTake = mode === "keep" && Array.isArray(settings.alone) && (settings.alone.includes("out-of-now") || settings.alone.includes("drop"));
			const working = mayTake ? await Promise.resolve().then(() => workingRefs(project)).catch((error) => { log("roadmap_work_unread", { jobId, project, code: typeof error?.code === "string" ? error.code : "error" }); return null; }) : null;
			const applied = applyRoadmapPlan({ plan: parsed.plan, current, items, pins, settings: { mode, alone: settings.alone, movesPerUpdate: settings.movesPerUpdate, nowLimit: settings.nowLimit, working } });
			const counts = { applied: applied.changes.filter((c) => c.outcome === "applied").length, clamped: applied.clamped, requests: applied.requests.length };
			if (mode === "advise") {
				const kept = await store.setProposal(project, { basis: current ? roadmapId(current) : null, roadmap: parsed.plan.roadmap, goalsProposal: parsed.plan.goalsProposal, changes: applied.changes, at: new Date(at).toISOString(), jobId });
				if (kept?.outcome === "busy") return await done("refused", "plan-busy");
				await askDecisions(parsed.plan.decisions);
				return await done("proposed", null, { proposed: applied.changes.length, requests: applied.requests.length });
			}
			// The log row names each change and its outcome (references, lanes and kinds, and the goal the flow said it is for, never a reason), for the tab's What changed.
			const { forGoal } = parsed.plan;
			const known = Object.keys(forGoal).length === 0 ? new Set() : await Promise.resolve().then(() => goalIds(project)).catch((error) => { log("roadmap_goals_unread", { jobId, project, code: typeof error?.code === "string" ? error.code : "error" }); return new Set(); });
			const goalOf = (ref) => (Object.hasOwn(forGoal, ref) && known.has(forGoal[ref]) ? { goal: forGoal[ref] } : {});
			const changed = applied.changes.slice(0, 40).map(({ ref, from, to, kind, outcome }) => ({ ref, from, to, kind, outcome, ...goalOf(ref) }));
			const write = await store.write(project, { roadmap: applied.roadmap, expectedId: stored?.id ?? null, writer: { kind: "roadmap-job", jobId, ...(command !== null && { command }) }, row: { outcome: "applied", ...counts, changes: changed }, now: at });
			if (write.outcome === "stale") return await done("refused", "plan-stale");
			if (write.outcome === "busy") return await done("refused", "plan-busy");
			// This update's requests replace the last one's; an update that asks nothing clears them, since the flow that asked
			// them no longer does, judged on a newer roadmap.
			const settled = applied.requests.length > 0 ? await store.setProposal(project, { basis: write.id, roadmap: null, requests: applied.requests, changes: applied.changes.filter((c) => c.outcome === "request"), at: new Date(at).toISOString(), jobId }) : await store.clearProposal(project);
			// A person's edit held the lock: the roadmap is kept, and the requests wait for the next update.
			if (settled?.outcome === "busy") log("roadmap_proposal_busy", { jobId, project });
			await askDecisions(parsed.plan.decisions);
			// Drive mode's shadow: what drive would start on the roadmap just kept, journaled; nothing starts here.
			if (settings.mode === "drive" && driveStore) await journalDrive({ project, entry, roadmap: applied.roadmap, id: write.id, read, settings });
			return await done("applied", null, { id: write.id, ...counts });
		} catch (error) {
			log("roadmap_collect_failed", { jobId, project, code: typeof error?.code === "string" ? error.code : "error" });
			return { project, outcome: "refused", reason: "plan-collect-error" };
		}
	};
}
