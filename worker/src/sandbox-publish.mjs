/**
 * One rule for a published sandbox port (issues #362 and #1360): `3000`, or `8080:3000` for port 3000 in the shell on the
 * host's 8080. Every reader takes it from here, so the console's field, the opener's link and `--publish` cannot part.
 *
 * There is no place for an address. A shell holds whatever the agent wrote, so its port is bound to 127.0.0.1 always
 * (`parsePublish`, sandbox.mjs), and a value that names an address, a range or a protocol is not a port here.
 *
 * A leaf that imports nothing: the console's bundle and the opener's protocol read it, and neither may load a runtime.
 */
export const SANDBOX_PORT_WANT = "want <port> or <hostPort>:<containerPort>; the bind address is always 127.0.0.1";

const inPortRange = (n) => Number.isInteger(n) && n >= 1 && n <= 65535;

/** `{ host, container }` for a value `--publish` takes, or null. ASCII digits only: `\d` without the `u` flag is just those. */
export function publishPorts(value) {
	const match = typeof value === "string" ? /^(\d{1,5})(?::(\d{1,5}))?$/.exec(value) : null;
	const host = match && Number(match[1]);
	const container = match && Number(match[2] ?? match[1]);
	return match && inPortRange(host) && inPortRange(container) ? { host, container } : null;
}

/**
 * The one spelling of a published port in an opener link: no leading zero, no space, `3000` rather than `3000:3000`. Null
 * for anything that is not a port, so a link holds one checked number or two and never the text a person typed.
 */
export function canonicalPublish(value) {
	const ports = publishPorts(typeof value === "string" ? value.trim() : value);
	return ports === null ? null : ports.host === ports.container ? `${ports.host}` : `${ports.host}:${ports.container}`;
}
