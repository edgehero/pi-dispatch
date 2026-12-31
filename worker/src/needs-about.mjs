/**
 * What a message says of the request it is about, beside its closed words (issue #1724, `INT-ON-NEEDS-PERSON-HOOK-CONTRACT`): its project, how
 * many goals wait behind it, and the task it stands on. Read from what is kept already, once a request is claimed: no forge call and no model.
 */
import { heldUp } from "./goal-state.mjs";
import { standing } from "./goal-read.mjs";
import { projectOf } from "./projects.mjs";
import { questionItemOf } from "./question-record.mjs";
import { localItemOf } from "./local-item.mjs";
import { workItemOf } from "./work-record.mjs";

/**
 * The task a request stands on, as `{ item, project }`, `project` for a folder's task alone. A request on a pull request has no item here: its task is often
 * an issue's, which only the board knows, and the list opens the request itself.
 */
function standsOn(record) {
	const on = record === null ? null : questionItemOf(record);
	if (on === null) return { item: null, project: null };
	if (on.kind === "local") return { item: localItemOf(on.repo, on.target.number), project: on.repo };
	return { item: on.target.type === "issue" ? workItemOf(on.kind, on.repo, on.target) : null, project: null };
}
const quiet = (promise) => Promise.resolve(promise).catch(() => null);

/**
 * `makeNeedsAbout({ questions, approvals, projects, residents, goals })` -> `about({ event, cue, id, jobId })` -> `{ project, goals, item }`, each null where it is not known.
 * `questions` and `approvals` the stores, `projects()` the parsed projects.json, `residents()` the always-on automations by name, `goals()` `makeGoalReader`'s read, `itemProject(item)` the project a task's own record names.
 * A fault and a login are several projects' at once, and the pull request that takes a merge out is no request yet: neither has any of the three, and nor has a machine.
 */
export function makeNeedsAbout({ questions, approvals, projects, residents = () => null, goals, itemProject = async () => null }) {
	return async function about({ event, cue, id, jobId }) {
		// A finished task holds nothing up, and one that takes long waits for nobody. The id of both is the task itself.
		if (event === "done" || event === "late") return { project: await quiet(itemProject(id)), goals: null, item: id };
		if (event === "fault" || event === "sign-in" || event === "machine" || (event === "main" && cue === "take-out")) return { project: null, goals: null, item: null };
		// A gate's approval is kept in the one store, everything else that asks in the other.
		const [asked, approval] = await Promise.all([quiet(questions.read(id)), event === "approval" ? quiet(approvals.read(id)) : null]);
		const record = asked?.ok && asked.record ? asked.record : approval?.ok && approval.request ? approval.request : null;
		const read = await quiet(goals());
		const waits = read === null ? null : heldUp(standing(read).goals).get(id)?.goals.length ?? 0;
		const on = standsOn(record);
		const own = event === "resident-question" ? residents()?.[jobId]?.project ?? null : null;
		return { project: own ?? on.project ?? (record === null ? null : projectOf(record, projects() ?? [])), goals: waits, item: on.item };
	};
}
