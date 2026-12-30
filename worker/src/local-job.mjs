import { askedLogins } from "./login-choice.mjs";
import { askedOnlyLogins } from "./login-limits.mjs";

/** Reviewed local execution fields shared by schedules and event commands (#911). Never accept an event subset here. */
export function localRunData(run) {
	return {
		kind: "local", folder: run.folder, flow: run.flow, task: run.task,
		...(run.command !== undefined && { command: run.command }),
		provider: run.provider, model: run.model, maxTurns: run.maxTurns,
		github: run.github, packages: run.packages, image: run.image,
		...Object.fromEntries([
			"backend", "excludeTools", "excludeExtensions", "excludeExtensionTools", "mcp", "privateEndpoints", "locks", "thinkingLevel", "requires", "models", "fallbackModels", "auxiliaryModels", "modelSelection",
			"maxCostUsd", "maxSubscriptionUsd", "idleTimeoutMinutes", "stallTimeoutMinutes", "maxMinutes", "skillsDir", "secrets", "secretFiles", "secretsProfile", "secretBundle",
		].filter((key) => run[key] !== undefined).map((key) => [key, run[key]])),
		resume: run.resume,
		...(run.portfolio !== undefined && { portfolio: run.portfolio }),
		// Issue #1254: the project a roadmap job keeps, at job level as `portfolio` rides, re-checked against the live file.
		...(run.roadmap !== undefined && { roadmap: run.roadmap }),
		...(run.progress === true && { progress: true }),
		...(run.proposeViews === true && { proposeViews: true }),
		...(run.steer === true && { steer: true }),
		...(run.worker !== undefined && { worker: run.worker }),
		// Issue #1605: the logins it names, which place the job and never choose.
		...askedLogins(run),
		...askedOnlyLogins(run),
	};
}
