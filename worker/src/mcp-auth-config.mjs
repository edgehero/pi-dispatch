/** Where a host keeps its sign-ins to MCP servers, and the service over them (issue #1264, `mcp-auth.mjs`). */
import { authError } from "./auth-store.mjs";
import { createMcpAuthService } from "./mcp-auth.mjs";
import { readOverlayMcp } from "./mcp-config.mjs";
import { heldMcpAuthStore, mcpAuthStoreDir, privateStoreExposed } from "./private-store-boundary.mjs";

/**
 * The folder no local job may hold, asked per job, or null: where a sign-in is kept, or mcp.json asks this host for one. A file
 * that cannot be read asks for none, and nobody can sign in by it either.
 */
export function guardedMcpAuthStore(config, { read = readOverlayMcp } = {}) {
	const asked = () => {
		if (!config.globalPiDir) return false;
		try { return Object.values(read(config.globalPiDir)?.servers ?? {}).some((server) => server.signIn?.host === config.workerName); } catch { return false; }
	};
	return heldMcpAuthStore(mcpAuthStoreDir(config), { asked });
}

/** This host's service, or null where it has no overlay, so no `mcp.json` either. */
export function configuredMcpAuth({ config, now = Date.now, ...seams }) {
	if (!config.globalPiDir) return null;
	const storeDir = mcpAuthStoreDir(config);
	const placed = () => {
		for (const root of [config.globalPiDir, config.jobsDir, config.sandboxDir]) if (root && privateStoreExposed(root, storeDir)) throw authError("auth-store-location");
	};
	const readServers = () => {
		try { return readOverlayMcp(config.globalPiDir)?.servers ?? {}; }
		catch (error) { throw authError("mcp-auth-config-unreadable", { transient: error?.mcpConfig !== true }); }
	};
	const service = createMcpAuthService({ readServers, storeDir, host: config.workerName, now, ...seams });
	// Judged when something would be written, never at a worker's start: a host that signs in to nothing is refused nothing.
	return { ...service, storeDir, heldStoreDir: () => heldMcpAuthStore(storeDir), async login(...args) { placed(); return service.login(...args); } };
}
