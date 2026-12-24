/**
 * What the councils that may decide are doing now, for `pi-dispatch status` and doctor (issue #1241): which of them decide, why one that its file lets
 * decide is in shadow all the same, and how many requests each settled in the last 24 hours. Read off the switch, the records and the counts a settle is held to, and
 * judged by the same function (`councilModeNow`). It writes nothing: a switch that ended is ended by a worker.
 */
import { COUNCIL_SETTLES } from "./council-count.mjs";
import { councilModeNow, makeCouncilSwitches } from "./council-decide.mjs";
import { COUNCIL_LISTED, COUNCIL_PREFIX, makeCouncilStore } from "./council-record.mjs";
import { councilOn } from "./council-settings.mjs";
import { formatMicros } from "./money.mjs";

/** Why a council whose file says `decide` is in shadow, by `councilModeNow`'s word: what is true, and what to do about it. */
export const COUNCIL_SHADOW_WHY = Object.freeze({
	off: Object.freeze({ says: "nobody switched it on, or it was switched off since", fix: null }),
	bar: Object.freeze({ says: "fewer than 9 of its newest 10 requests agreed with you", fix: "nothing to repair: it counts on in shadow, and a person may switch it on again once they do" }),
	changed: Object.freeze({ says: "it was switched on for another council: the members, their models, the rounds, the notes, the project's repositories or the release's rules changed, or its mandate grew", fix: "nothing to repair: its record starts again in shadow" }),
	older: Object.freeze({ says: "Valkey's data was put back, and its switch with it", fix: "nothing to repair: switch it on again when its record is what you expect" }),
	newer: Object.freeze({ says: "a later pi-dispatch wrote its switch", fix: "run the same release on every host" }),
	unread: Object.freeze({ says: "its switch or its record could not be read", fix: "check that Valkey answers, and that no other program writes `council:` keys" }),
});

/**
 * One row a project whose council's file says `decide`: `{ project, now, why, lately, of }`, `now` `decide` or `shadow` with `why` in one word, `lately`
 * its settles of the last 24 hours against the `of` it may make, or null where nobody could read them. `projects` are the projects file's.
 */
export async function readCouncilStatus({ redis, projects, now = Date.now, prefix = COUNCIL_PREFIX }) {
	const store = makeCouncilStore({ redis, now, prefix });
	const switches = makeCouncilSwitches({ redis, now, prefix });
	return Promise.all(projects.filter((project) => project?.council?.mode === "decide").map(async (project) => {
		const of = COUNCIL_SETTLES.project;
		try {
			const [{ held }, { records }, lately] = await Promise.all([switches.read(project.id), store.list(project.id, { limit: COUNCIL_LISTED }), store.settledLately(project.id)]);
			const { mode, why } = councilModeNow(project, held, records);
			return { project: project.id, now: mode, why, lately, of };
		} catch { return { project: project.id, now: "shadow", why: "unread", lately: null, of }; }
	}));
}

/**
 * The councils that never start on their own cap, whatever their mode: `[{ project, mode, capUsd, needsUsd }]`, the amount in whole cents, up. One in shadow asks no member, so it proves
 * nothing however long it stands, and nobody is told but by `cap-reached` on each request. `overlay` is the overlay's models (`readOverlayModels`), null for none. A council
 * with a model whose price is not known is not among them: nobody can say.
 */
export async function councilsThatNeverStart(projects, overlay) {
	const on = projects.filter((project) => councilOn(project?.council));
	if (on.length === 0) return [];
	const [{ councilCostOf, councilModelIn }, { decisionModelIn }] = await Promise.all([import("./council-cost.mjs"), import("./model-status.mjs")]);
	const models = { modelOf: (ref) => councilModelIn(overlay, ref), classifierOf: (ref) => decisionModelIn(overlay, ref) };
	return on.flatMap(({ id, council }) => {
		const { holds, capMicros, startMicros } = councilCostOf(council, models);
		return holds === "none" ? [{ project: id, mode: council.mode, capUsd: formatMicros(capMicros), needsUsd: formatMicros(Math.ceil(startMicros / 10_000) * 10_000) }] : [];
	});
}

/** Doctor's lines for those. */
export const councilCapChecks = (short) => short.map(({ project, capUsd, needsUsd }) => ({
	ok: false, warn: true,
	label: `Project ${project}'s council never starts: its cap is $${capUsd}, and its models need $${needsUsd} before the first vote. No member is asked, nothing is counted, and every request comes to you`,
	fix: `set the council's \`maxCostUsd\` to at least ${needsUsd}, on the project's page or in projects.json, or give it smaller models`,
}));

/** Doctor's lines over those rows. `uncapped` are the automations whose run may go on at no dollar cap (`uncappedTriggers`), or null where the triggers file could not be read. */
export function councilChecks(rows, { uncapped = [] } = {}) {
	const checks = rows.map(({ project, now, why, lately, of }) => {
		if (now === "decide") return { ok: true, label: `Project ${project}'s council decides: it settled ${lately} of the ${of} requests it may settle in 24 hours${lately >= of ? ", so the next ones come to you" : ""}` };
		const { says, fix } = COUNCIL_SHADOW_WHY[why];
		return { ok: fix === null, ...(fix === null ? {} : { warn: true, fix }), label: `Project ${project}'s council is in shadow, so every request comes to you, although its file lets it decide: ${says}` };
	});
	if (rows.length > 0 && uncapped !== null && uncapped.length > 0) checks.push({
		ok: false, warn: true,
		label: `${uncapped.length === 1 ? `Trigger ${uncapped[0]} asks` : `Triggers ${uncapped.join(", ")} ask`} questions a council could answer, and a run may go on there at no dollar cap, so no council is switched on and none of those is settled`,
		fix: "set `run.maxCostUsd` on it, or `PI_MAX_COST_USD` for the deployment; or leave it out with `run.council: false`",
	});
	return checks;
}
