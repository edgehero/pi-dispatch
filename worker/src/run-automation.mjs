/**
 * Which automation a run record came from, as the triggers file stands now: the one rule for every page's counts (issue #175) and for
 * the week's record (issue #1572). A cron run and a test of main name their automation by its id, a local event by its identity, and
 * every other forge run by the row it matched, which is believed only while the row's type still agrees.
 *
 * `rows` are display rows: `{ index, type, id, forge, runKind, localEventDigest }`, the console's own (`readTriggers`) or
 * `automationRows` below. Pure.
 */
import { automationName } from "./automation-name.mjs";
import { cronRunOf } from "./bullmq-internals.mjs";
import { isForgeKind } from "./forges.mjs";
import { localEventDigest } from "./local-event.mjs";
import { mainRunOf, recordTypeMatches } from "./trigger-identity.mjs";
import { asWritten } from "./triggers.mjs";

/** The rows as this rule looks them up, made once for a whole read. */
export function automationIndex(rows) {
	const list = (Array.isArray(rows) ? rows : []).filter((t) => Number.isInteger(t?.index));
	const byId = (type) => new Map(list.filter((t) => t.type === type && typeof t.id === "string" && t.id !== "").map((t) => [t.id, t]).reverse());
	return { crons: byId("cron"), mains: byId("after_merge"), local: list.filter((t) => t.runKind === "local"), at: new Map(list.map((t) => [t.index, t])) };
}

/**
 * The row `record` came from; `false` for a forge or event run whose automation nobody can name any more, which a count says apart; and
 * null for a run that says nothing of one (started by hand, or by another run).
 */
export function automationOfRun(record, index) {
	const jobId = typeof record?.jobId === "string" && record.jobId !== "" ? record.jobId : null;
	if (jobId === null) return null;
	const event = record.kind === "local" ? record.localEvent : null;
	if (event) return index.local.find((t) => t.id === event.id && t.forge === event.forge && t.type === event.type && t.localEventDigest === event.digest) ?? false;
	// Cron first: the raw cron job id names its scheduler outright (`cronRunOf`, any id length).
	const run = cronRunOf(jobId);
	const cron = run === null ? undefined : index.crons.get(run.id);
	if (cron) return cron;
	if (!isForgeKind(record.kind)) return null;
	const test = mainRunOf(jobId);
	if (test !== null) {
		const main = index.mains.get(test.id);
		return main !== undefined && main.forge === record.kind ? main : false;
	}
	// A record with no persisted row (before #54), or whose row is another automation's by now, is nobody's.
	const at = Number.isInteger(record.triggerIndex) ? index.at.get(record.triggerIndex) : undefined;
	return at !== undefined && recordTypeMatches(record, at.type) ? at : false;
}

/**
 * The rows of a triggers file as `parseTriggers` read it, an automation that is off among them. `name` is what a person calls it, or null
 * where it has none, and `called` the words a page uses either way.
 */
export function automationRows(triggers) {
	return (Array.isArray(triggers) ? triggers : []).map(asWritten).flatMap((t, index) => {
		if (t?.on === undefined || t.run === undefined) return [];
		const local = t.run.kind === "local" && !["cron", "watch"].includes(t.on.type);
		return [{
			index, type: t.on.type, id: typeof t.on.id === "string" ? t.on.id : null,
			forge: local ? t.on.forge ?? null : isForgeKind(t.run.kind) ? t.run.kind : null,
			...(local && { runKind: "local", localEventDigest: localEventDigest(t) }),
			name: automationName(t, index, () => null), called: automationName(t, index),
		}];
	});
}
