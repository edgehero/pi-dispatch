/**
 * Which automations do not start on a login once a job may cost up to an amount beside its plan there (issue #1640): the worker refuses a
 * job that has no dollar limit, or one above that amount (`auth-credit-cap-required`, subscription-runtime.mjs `check`). For the preview of
 * that amount, over this host's own triggers, projects and settings, by the worker's own reading of each: the login as login-source.mjs
 * chooses it for new work, and the limit and the models as a pickup takes them.
 *
 * WHAT WAS NOT READ IS NEVER "NONE": `unread` names it by a closed word, and no list is given then. A pool that has another provider's
 * model too goes on with that one, so it does not stop: it only never draws this login. An automation whose model a role chooses may be
 * one of them, and counts, since nobody can say here that it is not.
 */
import * as nodeFs from "node:fs";
import { automationLabel } from "./automation-name.mjs";
import { effectiveCostCapMicros, parseUsdMicros } from "./money.mjs";
import { splitModelEntry, subscriptionRoutes } from "./model-ref.mjs";
import { automationScope, possibleJobsOf } from "./never-takes-effect.mjs";
import { loadProjects, projectOf } from "./projects.mjs";
import { readOverlay, resolveSettings } from "./runtime-settings.mjs";
import { parseTriggersDocument } from "./triggers.mjs";

/** A watch rule, a command, and a test of main that the repository's own checks prove call no model. */
const callsNone = ({ on, run }) => on?.type === "watch" || run === undefined || run.command !== undefined || run.main?.proof === "checks";

export function makeOverExtra({ host, config, fs = nodeFs }) {
	function read() {
		const unread = [];
		const part = (word, use) => { try { return use(); } catch { unread.push(word); return null; } };
		const settings = part("settings", () => {
			const said = resolveSettings(config, readOverlay(config.settingsFile));
			if (said.invalid) throw new Error("settings");
			return said;
		});
		const projects = part("projects", () => loadProjects({ projectsFile: config.projectsFile }, fs));
		const triggers = part("automations", () => {
			// Without the file nobody can say what the jobs this host takes are.
			if (!config.triggersFile) throw new Error("automations");
			const text = fs.readFileSync(config.triggersFile, "utf8");
			return { rows: JSON.parse(text).triggers, residents: parseTriggersDocument(text, config.triggersFile).residents ?? {} };
		});
		return { unread: unread.sort(), settings, projects, triggers };
	}

	/** `login` `{ provider, id }`, `bound` the login its provider's work uses here where nobody chose one. */
	return function overExtra({ provider, id }, bound, micros) {
		const { unread, settings, projects, triggers } = read();
		if (unread.length > 0) return { stops: [], unread };
		const fits = (cap) => cap !== null && cap <= micros;
		const ofProject = (project) => projects.find((row) => row.id === project)?.logins?.[provider];
		/** Whether new work of this automation may start on the login: what it chose, else its project, else the default. Of a whole forge any project's counts. */
		const mayUse = (entry) => {
			const chosen = entry.run.logins?.[provider];
			if (chosen !== undefined) return chosen === id;
			const scope = automationScope(entry);
			if (scope !== null) return (ofProject(projectOf(scope, projects)) ?? bound) === id;
			return bound === id || projects.some((row) => row.logins?.[provider] === id);
		};
		const stopped = (entry) => {
			if (entry.off === true || callsNone(entry) || (entry.run.worker !== undefined && entry.run.worker !== host) || !mayUse(entry)) return false;
			const jobs = possibleJobsOf(entry, { settings, allowedModels: config.allowedModels ?? null });
			if (jobs === null) return !fits(effectiveCostCapMicros(entry.run.maxCostUsd, settings.maxCostUsd));
			// A pool's candidates are drawn one at a time, so one of another provider still starts.
			const over = jobs.map((job) => !fits(job.maxCostMicros) && subscriptionRoutes(job).some((ref) => ref.provider === provider));
			return entry.run.modelSelection === undefined ? over.includes(true) : !over.includes(false);
		};
		const residents = Object.entries(triggers.residents).filter(([, entry]) => {
			if (entry.worker !== host || !(entry.models ?? []).some((ref) => splitModelEntry(ref)?.provider === provider)) return false;
			if ((entry.logins?.[provider] ?? (entry.project ? ofProject(entry.project) : undefined) ?? bound) !== id) return false;
			return !fits(parseUsdMicros(entry.dayHoldUsd, "dayHoldUsd"));
		});
		return {
			stops: [
				...triggers.rows.flatMap((entry, index) => (stopped(entry) ? [{ kind: "automation", name: automationLabel(entry, index) }] : [])),
				...residents.map(([name]) => ({ kind: "resident", name })),
			],
			unread: [],
		};
	};
}
