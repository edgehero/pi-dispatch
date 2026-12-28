/**
 * The deployment's files read for the proof of what never takes effect (issue #1325), for `pi-dispatch triggers check`:
 * the pause windows, the scoped limits, the projects, the settings overlay over this deployment's environment, and the
 * local model servers. The console hands `neverTakesEffect` the same files as its own readers hold them.
 *
 * Each by the worker's own loader. One that does not load is null, which the proof names (`untold`) instead of judging a
 * cap or an hour without it. Reads files alone: which providers a machine has on a plan is in no file read here, so every
 * provider that may be on one counts as if it were, and a cap only an API key would refuse is said only of the others.
 */
import { existsSync as fsExistsSync, readFileSync } from "node:fs";
import { loadConfig } from "./config.mjs";
import { builtinModel } from "./model-catalog.mjs";
import { loadModelEndpoints, readOverlayModels } from "./model-endpoints.mjs";
import { neverTakesEffect } from "./never-takes-effect.mjs";
import { loadPauseWindows } from "./pause-windows.mjs";
import { loadProjects } from "./projects.mjs";
import { defaultRepeatStrategy } from "./queue.mjs";
import { readOverlay, resolveSettings } from "./runtime-settings.mjs";
import { loadScopedLimits } from "./scoped-limits.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";

/** Every environment key the proof's files and caps are found by. None is a secret. */
export const NEVER_ENV_KEYS = Object.freeze(["PI_PAUSE_WINDOWS_FILE", "PI_SCOPED_LIMITS_FILE", "PI_PROJECTS_FILE", "PI_SETTINGS_FILE", "PI_MODEL_ENDPOINTS_FILE", "PI_GLOBAL_PI_DIR", "PI_ALLOWED_MODELS", "PI_PROVIDER", "PI_MODEL", "PI_MAX_COST_USD", "PI_DAILY_COST_USD", "PI_WEEKLY_COST_USD", "PI_MONTHLY_COST_USD"]);

const orNull = (read) => {
	try {
		return read();
	} catch {
		return null;
	}
};

/**
 * `neverTakesEffect` over `triggers` and `modelPools` (the loader's), with the files `env` names. `env` holds `NEVER_ENV_KEYS` as the
 * deployment resolves them, or null when they could not be told: then only what the triggers file itself proves is said.
 * `home` is where the settings overlay lives when no key names it; unknown, the settings are unread.
 */
export function neverOfFiles(triggers, { env, modelPools = {}, home = undefined, cwd = process.cwd(), fs = { readFileSync, existsSync: fsExistsSync }, now }) {
	const nextRunOf = (pattern) => defaultRepeatStrategy(now, { pattern });
	const config = env === null ? null : orNull(() => loadConfig({ ...env }, { fileExists: fs.existsSync }));
	if (config === null) return neverTakesEffect({ triggers, windows: null, limits: null, projects: null, settings: null, nextRunOf, now });
	const settingsFile = env.PI_SETTINGS_FILE || (typeof home === "string" && home !== "" ? `${home}/.pi-dispatch/settings.json` : null);
	const settings = settingsFile === null ? null : orNull(() => resolveSettings(config, readOverlay(settingsFile, { fs })));
	const endpoints = orNull(() => {
		const declared = loadModelEndpoints(config, { ...fs, cwd });
		return declared.length === 0 ? { endpoints: [], models: null } : { endpoints: declared, models: readOverlayModels(config.globalPiDir, { readFileSync: fs.readFileSync }) };
	});
	return neverTakesEffect({
		triggers,
		windows: orNull(() => loadPauseWindows(config, fs)),
		limits: orNull(() => loadScopedLimits(config, fs)),
		projects: orNull(() => loadProjects(config, fs)),
		settings: settings === null || settings.invalid ? null : settings,
		allowedModels: config.allowedModels,
		modelPools,
		planProviders: new Set(SUBSCRIPTION_ROUTE_PROVIDERS),
		modelEndpoints: endpoints,
		modelEndpointsUnread: endpoints === null,
		builtinModel,
		nextRunOf,
		now,
	});
}
