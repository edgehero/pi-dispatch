// Issue #1264: what `pi-dispatch doctor` says about the MCP servers a host signs in to (REQ-MCP-HOST-SIGN-IN), from the rows
// `mcp-auth.mjs` `status()` answers: names, closed words and instants, never a token. Pure apart from the read it is handed.

import { MCP_AUTH_WORDS } from "./mcp-sign-in-view.mjs";

const login = (server) => `sign in on the console's Connections page, or run \`pi-dispatch mcp login ${server}\` on this host: docs/mcp.md`;

/**
 * One line per server of mcp.json with a `signIn`, and one per sign-in this host still keeps for a server it no longer signs in
 * to. A server that needs a person is a WARNING, not a failure: `up` stops on a failure, and the console a person signs in from
 * would not start. `off` names the servers mcp.json turns off, which no job can use. `liveHosts` are the hosts with a live row,
 * judged only where there is one, since a worker without a `PI_WORKER_NAME` publishes none.
 */
export function mcpSignInChecks({ read, off = [], liveHosts = [] }) {
	let rows;
	try {
		rows = read() ?? [];
	} catch (error) {
		const why = Object.hasOwn(MCP_AUTH_WORDS, error?.code) ? MCP_AUTH_WORDS[error.code] : "the folder that holds them could not be read";
		return [{ ok: false, warn: true, label: `This host's sign-ins to MCP servers could not be read: ${why}`, fix: "check the owner and permissions of the `mcp-auth` folder beside the settings file: docs/mcp.md. Until it reads, a job that names such a server is retried, then refused" }];
	}
	const checks = [];
	for (const row of rows) {
		const name = `MCP server ${row.server}`;
		const warn = (label, fix) => checks.push({ ok: false, warn: true, label: `${name}${label}`, fix });
		if (row.state === "left-over") {
			warn(`: this host still keeps a sign-in for it, and mcp.json no longer asks this host for one`, `run \`pi-dispatch mcp logout ${row.server}\` to end it, or put the entry back`);
			continue;
		}
		if (off.includes(row.server)) continue;
		if (row.state === "connected") {
			checks.push({ ok: true, label: `${name}: this host is signed in${row.renewable === false && row.expiresAt !== null ? ", and its access cannot be renewed: sign in again when it ends" : row.expiresAt === null ? "" : " and renews its access"}` });
		} else if (row.state === "other-host") {
			if (liveHosts.length === 0 || liveHosts.includes(row.ownerHost)) checks.push({ ok: true, label: `${name}: ${row.ownerHost} signs in to it, so its jobs run there` });
			else warn(`: its sign-in is kept on ${row.ownerHost}, and no running worker has that name, so its jobs wait`, "start that worker, or name one that runs in the server's `signIn.host` in mcp.json: docs/mcp.md");
		} else if (row.state === "refresh-uncertain") {
			warn(": the vendor did not confirm the last renewal of its access, which is tried again", `if this stays, ${login(row.server)}`);
		} else if (row.state === "unavailable") {
			warn(": this host's sign-in to it could not be read", `run \`pi-dispatch mcp login ${row.server}\` on this host: it replaces a damaged file, and says so where the owner or permissions of the \`mcp-auth\` folder are wrong`);
		} else {
			const said = { "reauth-required": "the vendor ended this host's sign-in", changed: "its entry changed since a person signed in" }[row.state] ?? "nobody is signed in to it on this host";
			warn(`: ${said}, so a job that names it is refused before it spends`, login(row.server));
		}
	}
	return checks;
}
