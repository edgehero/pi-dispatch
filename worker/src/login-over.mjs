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
import { chooseLogins } from "./login-limits.mjs";
import { effectiveCostCapMicros, parseUsdMicros } from "./money.mjs";
import { splitModelEntry, subscriptionRoutes } from "./model-ref.mjs";
import { automationScope, possibleJobsOf } from "./never-takes-effect.mjs";
import { loadProjects, projectOf } from "./projects.mjs";
import { readOverlay, resolveSettings } from "./runtime-settings.mjs";
import { parseTriggersDocument } from "./triggers.mjs";

/** A watch rule that only writes an issue, a command, and a test of main that the repository's own checks prove call no model. A watch rule that investigates runs an agent. */
const callsNone = ({ on, run }) => (on?.type === "watch" && run?.mode === "issue") || run === undefined || run.command !== undefined || run.main?.proof === "checks";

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
			const { residents = {}, dispatchers = {}, modelPools, loginGroups } = parseTriggersDocument(text, config.triggersFile);
			return { rows: JSON.parse(text).triggers, residents, dispatchers, modelPools, loginGroups };
		});
		return { unread: unread.sort(), settings, projects, triggers };
	}

	/** `login` `{ provider, id }`, `bound` the login its provider's work uses here where nobody chose one. */
	return function overExtra({ provider, id }, bound, micros) {
		const { unread, settings, projects, triggers } = read();
		if (unread.length > 0) return { stops: [], unread };
		const fits = (cap) => cap !== null && cap <= micros;
		// The worker's own answer (login-limits.mjs). Work it refuses starts on no login, so it does not stop here either: null.
		const startOf = (automation, project) => {
			const said = chooseLogins({ automation, project: projects.find((row) => row.id === project) ?? null, groups: triggers.loginGroups });
			return said.refused ? null : said.logins[provider] ?? bound;
		};
		/** Whether new work of this automation may start on the login: what it chose, else its project, else the default. Of a whole forge any project's counts. */
		const mayUse = (entry) => {
			const scope = automationScope(entry);
			return (scope !== null ? [projectOf(scope, projects)] : [null, ...projects.map((row) => row.id)]).some((project) => startOf(entry.run, project) === id);
		};
		// A watch rule may ask another model first whether to investigate.
		const decides = (entry) => { const ref = splitModelEntry(entry.decide?.model); return ref === null ? {} : { watchDecisionModel: { provider: ref.provider, id: ref.model } }; };
		// That question is a job with a limit of its own, and the investigation another, so either can be refused (watch-runtime.mjs).
		const asksWithin = (entry) => entry.decide == null || fits(effectiveCostCapMicros(entry.decide.maxCostUsd, settings.maxCostUsd));
		const stopped = (entry) => {
			if (entry.off === true || callsNone(entry) || (entry.run.worker !== undefined && entry.run.worker !== host) || !mayUse(entry)) return false;
			const jobs = possibleJobsOf(entry, { settings, allowedModels: config.allowedModels ?? null, modelPools: triggers.modelPools, projects });
			if (jobs === null) return !fits(effectiveCostCapMicros(entry.run.maxCostUsd, settings.maxCostUsd));
			// A pool's candidates are drawn one at a time, so one of another provider still starts.
			const over = jobs.map((job) => (!fits(job.maxCostMicros) || !asksWithin(entry)) && subscriptionRoutes({ ...job, ...decides(entry) }).some((ref) => ref.provider === provider));
			return entry.run.modelSelection === undefined ? over.includes(true) : !over.includes(false);
		};
		const residents = Object.entries(triggers.residents).filter(([, entry]) => {
			if (entry.worker !== host || !(entry.models ?? []).some((ref) => splitModelEntry(ref)?.provider === provider)) return false;
			if (startOf(entry, entry.project ?? null) !== id) return false;
			return !fits(parseUsdMicros(entry.dayHoldUsd, "dayHoldUsd"));
		});
		// A learning automation's decision and step are jobs of no project, so on the default login: a decision on the deployment's own model with
		// its classifier beside it (dispatcher-runtime.mjs), a step on its own model alone (dispatcher-workflow-runtime.mjs).
		const learning = bound !== id ? [] : Object.values(triggers.dispatchers).filter(({ mode, capMicros, decide, workflow }) => {
			const refs = mode === "workflow" ? [workflow.step.model] : [`${settings.provider}/${settings.model}`, decide.model];
			const cap = mode === "workflow" ? workflow.step.capMicros : capMicros, deployment = effectiveCostCapMicros(undefined, settings.maxCostUsd);
			return !fits(deployment === null ? cap : Math.min(cap, deployment)) && refs.some((ref) => splitModelEntry(ref)?.provider === provider);
		});
		return {
			stops: [
				...triggers.rows.flatMap((entry, index) => (stopped(entry) ? [{ kind: "automation", name: automationLabel(entry, index) }] : [])),
				...residents.map(([name]) => ({ kind: "resident", name })),
				...learning.map(({ id: name }) => ({ kind: "dispatcher", name })),
			],
			unread: [],
		};
	};
}
