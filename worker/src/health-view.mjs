/**
 * What a page, an agent or `/dispatch` reads of a deployment's health targets (issue #1316): `readHealth`, one answer for every
 * reader, over the triggers file as it is and the states the workers keep. Reads only.
 *
 * A viewer and an agent token read all of it but a probe's path, which is a place on a host: `probePaths` is an operator's and
 * is only there where the caller hands it in. Everything else is an id, a repository, a label of the reviewed file, a number,
 * a time or a word of a closed list.
 */
import { HEALTH_UNKNOWN_REASONS, makeHealthStore, readHealthState } from "./health-state.mjs";
import { healthIssueRules, healthRepairTriggersOf, makeHealthRepairStore, readHealthRepair } from "./health-repair.mjs";
import { isHealthSource } from "./watch-contract.mjs";
import { readWatchIssue } from "./watch-issue.mjs";

export { HEALTH_UNKNOWN_REASONS };

/**
 * `readHealth({ redis, doc, project, probePaths, now })`: `{ sources, projects }`. `doc` is `parseTriggersDocument`'s answer,
 * `project` one project's id or null for all. Each source is `{ source, project, intervalMinutes, targets, counts }`, `counts`
 * the targets by state, never adding an unknown one to those met; each target `{ id, measure, repo, label, probe, max, min, state,
 * value, atLeast, valueAt, at, offSince, unknown: { reason, since } | null, issues: [{ ruleId, repo, number, state, closeAfterMs }],
 * rules }`. `projects[<id>]` is `{ repair }`, null for a project no trigger's `run.healthRepair` names. A read of Valkey that
 * fails throws: a page says it could not read, and shows no state.
 */
export async function readHealth({ redis, doc, project = null, probePaths = null, now = Date.now }) {
	const store = makeHealthStore(redis);
	const repairs = makeHealthRepairStore(redis);
	const at = now();
	const sources = [];
	for (const [source, declared] of Object.entries(doc?.watchSources ?? {})) {
		if (!isHealthSource(declared) || (project !== null && declared.project !== project)) continue;
		const { intervalMinutes, targets } = declared.health;
		const states = await store.read(source);
		const rows = await Promise.all(targets.map(async (t) => {
			const { reason, unknownSince, ...shown } = readHealthState(states.get(t.id) ?? null, t, { now: at, intervalMinutes });
			const rules = healthIssueRules(doc, source, t.id);
			const issues = (await Promise.all(rules.map(async (rule) => ({ rule, issue: await readWatchIssue(redis, rule) })))).filter(({ issue }) => issue !== null).map(({ rule, issue }) => ({
				ruleId: rule.ruleId, repo: `${rule.target.kind}:${rule.target.repo}`, number: issue.issueId === null ? null : Number(issue.issueId), state: { pending: "opening", mapped: "open", closed: "closed" }[issue.state], closeAfterMs: issue.closeAfterMs,
			}));
			return {
				id: t.id, measure: t.measure, repo: t.repo ?? null, label: t.label ?? null, probe: t.probe ?? null, max: t.max ?? null, min: t.min ?? null,
				...shown, unknown: shown.state === "unknown" ? { reason, since: unknownSince } : null, issues, rules: rules.map((rule) => rule.ruleId),
				...(probePaths !== null && t.probe !== undefined && { probePath: Object.hasOwn(probePaths, t.probe) ? probePaths[t.probe] : null }),
			};
		}));
		const counts = { met: 0, off: 0, unknown: 0 };
		for (const row of rows) counts[row.state] += 1;
		sources.push({ source, project: declared.project, intervalMinutes, targets: rows, counts });
	}
	const ids = [...new Set([...sources.map((s) => s.project), ...(project === null ? [] : [project])])];
	const projects = {};
	for (const id of ids) {
		const triggers = healthRepairTriggersOf(doc.triggers, id).map(({ index }) => index);
		projects[id] = { repair: triggers.length === 0 ? null : { triggers, ...(await readHealthRepair(repairs, id)) } };
	}
	return { sources, projects };
}
