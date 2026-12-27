/**
 * What a job and an always-on automation propose of a project's views (issue #1328, `INT-PROJECT-VIEW` "Proposals"): one file each,
 * judged by the one validator and kept as a proposal, which a person adopts or dismisses. Neither ever makes a view.
 *
 *   - A JOB whose trigger sets `run.proposeViews` leaves `/outbox/view.json`, one spec, read once its run completed.
 *   - A RESIDENT of a project keeps `/pages/views.json` (`resident-views.mjs`), through the same step.
 *
 * Both files are written by a model: a regular file and never a link, bounded before it is read whole, and what is wrong is said
 * by closed words. Nothing here throws, since the run they come from is paid for (CONST-RETRY-INFRA-ONLY).
 */
import { createHash } from "node:crypto";
import nodeFs from "node:fs";
import { join } from "node:path";
import { laneFlowOf } from "./new-task-job.mjs";
import { findDuplicateKey } from "./json-duplicates.mjs";
import { readOutboxFile } from "./outbox-plan.mjs";
import { PROJECT_VIEW_MAX_BYTES, judgeProjectView } from "./project-view.mjs";
import { matchedEventType } from "./trigger-identity.mjs";

export const VIEW_FILE = "view.json";

/** The words a store's outcome is for what proposed: `{ outcome, reason }`. */
const REASONS = Object.freeze({ full: "view-full", busy: "view-busy", stale: "view-busy", corrupt: "view-store-unread", newer: "view-store-unread", invalid: "view-invalid", refused: "view-invalid" });
const outcomeOf = (done) => (done.outcome === "applied" ? { outcome: "proposed", reason: null } : done.outcome === "unchanged" ? { outcome: "unchanged", reason: null } : { outcome: "refused", reason: REASONS[done.outcome] ?? "view-store-unread" });

/**
 * A custom view's page as its own author names it (issue #1329): `{"name": "deps.html"}` alone is the file this run keeps in /artifacts, or a page
 * of this always-on automation, and `own` says which that is. A job names no other run's file: what it saw of one is text, and a page it chose by
 * that text would be shown under its name. `spec` is the text a file held or an object; anything that is no such spec comes back as it was.
 */
export function withOwnPage(spec, own) {
	let raw = spec;
	if (typeof raw === "string") {
		if (findDuplicateKey(raw) !== null) return spec;
		try { raw = JSON.parse(raw); } catch { return spec; }
	}
	const page = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw.page : null;
	if (page === null || typeof page !== "object" || Array.isArray(page)) return spec;
	if (Object.keys(page).join(",") === "name") return { ...raw, page: { ...own, name: page.name } };
	return "run" in page && page.run !== own.run ? { ...raw, page: null } : spec;
}

/** Judge one spec and leave it on the project: `{ outcome, reason, view?, field? }`. */
export async function proposeProjectView({ store, project, spec, by }) {
	const judged = judgeProjectView(spec);
	if (!judged.ok) return { outcome: "refused", reason: judged.reason, field: judged.field };
	try {
		return { ...outcomeOf(await store.propose(project, judged.view, { by })), view: judged.view.id };
	} catch {
		return { outcome: "refused", reason: "view-store-unread", view: judged.view.id };
	}
}

/** The jobs whose answer the worker acts on itself: a review before a merge, a council's vote, a draft, a watch's look, a dispatcher's choice. */
const DECIDES = Object.freeze(["answerDraft", "council", "taskDraft", "fixDraft", "watch", "questionGrouping", "modelPoolCheck", "dispatcherDecision"]);
const DECIDING_PURPOSES = Object.freeze(["merge-review", "answer-draft", "council", "task-draft", "fix-draft", "zero-touch-grouping", "model-pool-check", "dispatcher-decision"]);
/** Whether a job may propose a view: one its trigger lets, and never one that decides something. What it reads to decide is a stranger's, and what it leaves is that decision alone. */
export const mayProposeView = (job) => job?.proposeViews === true && !DECIDES.some((field) => job[field]) && !DECIDING_PURPOSES.includes(job.purpose);

/**
 * Which automation started a job, as its proposals are told apart by (`projectViewAuthor`'s `automation`), 16 hex, or null where the job does not say. A
 * schedule and a listener have an id. A forge automation has none: it is its row with its forge, its event and its own skill, so one that moved to another's row
 * is not taken for it, and a proposal is at worst left beside its newer one, never lost to a stranger's.
 */
export function proposingAutomation(job) {
	const row = job?.trigger?.matched?.index;
	const id = job?.trigger?.id;
	const who = Number.isSafeInteger(row) && row >= 0 ? ["row", row, job.kind ?? null, matchedEventType(job) ?? null, laneFlowOf(job) ?? null] : typeof id === "string" && id !== "" ? ["id", job.kind ?? null, id] : null;
	return who === null ? null : createHash("sha256").update(JSON.stringify(who)).digest("hex").slice(0, 16);
}

/** `collectView({ prepared, project, jobId, job })` -> the record's `viewProposal`, or null where the job proposed none. */
export function makeCollectView({ store, host = null, fs = nodeFs, log = () => {} }) {
	return async function collectView({ prepared, project, jobId, job = null }) {
		const said = (got) => {
			log("view_proposal", { jobId, project, outcome: got.outcome, reason: got.reason ?? null });
			return { project, ...got };
		};
		let text;
		try {
			text = readOutboxFile(fs, join(prepared.outboxDir, VIEW_FILE), PROJECT_VIEW_MAX_BYTES);
		} catch (error) {
			if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return null;
			return said({ outcome: "refused", reason: error?.reason === "plan-oversize" ? "view-oversize" : error?.reason === "plan-not-regular-file" ? "view-not-regular-file" : "view-unreadable" });
		}
		return said(await proposeProjectView({ store, project, spec: withOwnPage(text, { run: jobId, ...(host === null ? {} : { host }) }), by: { kind: "job", name: jobId, automation: proposingAutomation(job) } }));
	};
}
