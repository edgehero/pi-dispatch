/**
 * A job's logins, opened with no pi session (issue #1840).
 *
 * A subscription admits a call only once its guard is sealed (community-auth-adapter.mjs `installSubscriptionRegistrationGuard`), and until this
 * module only a pi session sealed it. The jobs that ask a model straight on the runtime have no session: a look at the goals, a draft of a task, a
 * fix, a project's parts, a goal's tasks or a To do's steps, a council, a model pool check and a question group. So every such call on ANY login was
 * refused before it was sent (`model-not-allowed`, measured on ChatGPT), and the worker refused a Claude login before that, because its reviewed
 * package never loaded.
 *
 * WHAT LOADS IS THE LOGIN'S OWN PACKAGE AND NOTHING ELSE. These jobs read titles, texts and code that strangers wrote, so no other staged package, no
 * extension of the overlay, no skill and nothing of the repository comes with it. The root is the one of the verified snapshot
 * (`verifySubscriptionAuthEntries` compared its content with the approved digest before this runs), never a list the job names.
 *
 * MEASURED before it was built (2026-12-31, all three approved packages, every request answered in the process): a call made this way carries the same
 * headers, billing line and identity block as the first call of a full session. The packages do that in the provider they register, not in a session's
 * events.
 */
import { DefaultResourceLoader, SettingsManager, getAgentDir } from "@earendil-works/pi-coding-agent";
import { GLOBAL_PI_DIR, underPackages } from "./loader.mjs";
import { configError } from "./outcome.mjs";
import { subscriptionRoute } from "./subscription-routes.mjs";

/** The roots of the reviewed packages these verified entries sign in with: only a login whose route has one, and only under the overlay's packages. */
export function loginPackageRoots(entries, { globalPiDir = GLOBAL_PI_DIR } = {}) {
	return underPackages(entries.filter((entry) => !subscriptionRoute(entry.provider).native).map((entry) => entry.root), globalPiDir);
}

/** That each login's package is among the loaded extensions, or the config error every job is ended with where one is not. */
export function assertLoginPackagesLoaded(entries, extensions) {
	for (const entry of entries) if (!subscriptionRoute(entry.provider).native && !extensions.some((extension) => extension.path.startsWith(`${entry.root}/`))) throw configError("the selected subscription adapter did not load");
}

/**
 * Opens `entries` on `runtime` and seals `registration`, the guard of these same entries. After the meter and the cost guard are installed, so a call a
 * package made while it loads would be metered and judged, and before the job's one call. A package that does not load, one that brings an extension from
 * anywhere else, or a registration the guard refuses ends the job as a config error, before anything is asked.
 */
export async function openLoginsAlone({ entries, runtime, registration, log, agentDir = getAgentDir(), globalPiDir = GLOBAL_PI_DIR, Loader = DefaultResourceLoader }) {
	if (!registration) return;
	if (entries.some((entry) => !subscriptionRoute(entry.provider).native)) {
		const roots = loginPackageRoots(entries, { globalPiDir });
		const loader = new Loader({
			// The image's own folder and not the job's: with every discovery off nothing is read from it either way.
			cwd: agentDir,
			agentDir,
			settingsManager: SettingsManager.inMemory({ packages: [], extensions: [] }),
			noContextFiles: true,
			noExtensions: true,
			noSkills: true,
			noPromptTemplates: true,
			noThemes: true,
			additionalExtensionPaths: roots,
		});
		await loader.reload();
		const { extensions, runtime: loaded } = loader.getExtensions();
		assertLoginPackagesLoaded(entries, extensions);
		if (extensions.some((extension) => !roots.some((root) => extension.path.startsWith(`${root}/`)))) throw configError("something else than the selected subscription adapter loaded");
		// pi's own step after a loader's reload (agent-session-services.js), which a session would have taken. A refused one latches the guard, and the seal below throws.
		const pending = [...loaded.pendingProviderRegistrations.splice(0).map(({ name, config }) => () => runtime.registerProvider(name, config)), ...loaded.pendingNativeProviderRegistrations.splice(0).map(({ provider }) => () => runtime.registerNativeProvider(provider))];
		for (const register of pending) {
			try {
				register();
			} catch {
				// said once, by the seal
			}
		}
		log("login_package_loaded", { packages: roots.length });
	}
	try {
		registration.seal(runtime);
	} catch {
		throw configError("the subscription provider registration conflicts with its approved adapter");
	}
}
