/** Which follow-ups restoring a backup starts again (issue #1309): a module of its own, so that a backup's command loads no triggers. */
import { followUpFits, followUpPolicyOf } from "./follow-up.mjs";
import { followUpsBackOn, parseProjects } from "./projects.mjs";
import { parseTriggers } from "./triggers.mjs";

/**
 * The automations that would start follow-ups by themselves once `then`'s files are back and do not start them now (issue #1309),
 * each `{ index, flow, forge }` by its row in the triggers file that comes back: follow-ups turned off or put in shadow since the
 * backup, a trigger gone since, a limit set since under which none fits, and a project whose opt-out the backup's file does not have
 * yet. Each is a paid run nobody asks for. `now` and `then` are `{ triggers, projects }` as text, null for a file that is not there;
 * one that does not load starts nothing here, since the worker refuses it too.
 */
export function followUpsStartingAgain(now, then) {
	const read = (parse, text, name) => { try { return text === null || text === undefined ? [] : parse(text, name); } catch { return []; } };
	const starts = (entry) => { const policy = followUpPolicyOf(entry); return policy !== null && policy.mode === "on" && followUpFits(policy); };
	const sameOf = (entry) => JSON.stringify([entry.on, entry.run.kind, entry.run.flow]);
	const before = new Set(read(parseTriggers, now.triggers, "triggers.json").filter(starts).map(sameOf));
	const optOutsGone = new Set(followUpsBackOn(read(parseProjects, now.projects, "projects.json"), read(parseProjects, then.projects, "projects.json")).map((member) => String(member).split(":")[0]));
	return read(parseTriggers, then.triggers, "triggers.json").flatMap((entry, index) => (starts(entry) && (!before.has(sameOf(entry)) || optOutsGone.has(entry.run.kind)) ? [{ index, flow: entry.run.flow, forge: entry.run.kind }] : []));
}
/** One of them in words, its row as the file counts. */
export const followUpLine = (r) => `trigger ${r.index} (flow ${r.flow}, ${r.forge})`;
