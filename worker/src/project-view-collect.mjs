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
import nodeFs from "node:fs";
import { join } from "node:path";
import { readOutboxFile } from "./outbox-plan.mjs";
import { PROJECT_VIEW_MAX_BYTES, judgeProjectView } from "./project-view.mjs";

export const VIEW_FILE = "view.json";

/** The words a store's outcome is for what proposed: `{ outcome, reason }`. */
const REASONS = Object.freeze({ full: "view-full", busy: "view-busy", stale: "view-busy", corrupt: "view-store-unread", newer: "view-store-unread", invalid: "view-invalid", refused: "view-invalid" });
const outcomeOf = (done) => (done.outcome === "applied" ? { outcome: "proposed", reason: null } : done.outcome === "unchanged" ? { outcome: "unchanged", reason: null } : { outcome: "refused", reason: REASONS[done.outcome] ?? "view-store-unread" });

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

/** `collectView({ prepared, project, jobId })` -> the record's `viewProposal`, or null where the job proposed none. */
export function makeCollectView({ store, fs = nodeFs, log = () => {} }) {
	return async function collectView({ prepared, project, jobId }) {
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
		return said(await proposeProjectView({ store, project, spec: text, by: { kind: "job", name: jobId } }));
	};
}
