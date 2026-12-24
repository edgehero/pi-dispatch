/** Secret-free terminal handoff. No URL field is ever interpreted as a command or configuration. */
import { WORKER_NAME_RE } from "./worker-name.mjs";
import { canonicalPublish } from "./sandbox-publish.mjs";

export const SANDBOX_OPEN_VERBS = Object.freeze(["open", "attach"]);
export const SANDBOX_OPEN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
/**
 * `publish` (issue #1360) is the only field a link may leave out: the port a new shell publishes on that host's 127.0.0.1,
 * in its one spelling (`canonicalPublish`). A port is published when a shell starts, so an attach takes none. An opener
 * from before it holds the whole link to one shape and refuses a longer one by name, so it never opens without the port.
 */
export function sandboxOpenFields({ verb, id, host, publish } = {}) {
	if (!SANDBOX_OPEN_VERBS.includes(verb)) throw new Error("the opener verb must be open or attach");
	if (typeof id !== "string" || !SANDBOX_OPEN_ID_RE.test(id)) throw new Error("the opener id is not a run or sandbox id");
	if (typeof host !== "string" || !WORKER_NAME_RE.test(host) || /\.(?:json|log)$/i.test(host)) throw new Error("the opener host is not a worker name");
	if (publish === undefined) return { verb, id, host };
	if (verb !== "open") throw new Error("the opener publishes a port only when it opens a shell, never when it attaches to one");
	if (typeof publish !== "string" || canonicalPublish(publish) !== publish) throw new Error("the opener port is not a port from 1 to 65535, or two of them as host:container");
	return { verb, id, host, publish };
}
export function sandboxOpenUrl(fields) {
	const { verb, id, host, publish } = sandboxOpenFields(fields);
	return `pi-dispatch-open://${verb}/${encodeURIComponent(id)}?host=${encodeURIComponent(host)}${publish === undefined ? "" : `&publish=${encodeURIComponent(publish)}`}`;
}
export const buildSandboxOpenUrl = sandboxOpenUrl;
export function parseSandboxOpenUrl(value) {
	if (typeof value !== "string" || value.length > 1024) throw new Error("the opener link is invalid");
	// Match the wire grammar before URL normalisation can hide a path traversal or a second decoding.
	const match = /^pi-dispatch-open:\/\/(open|attach)\/([^/?#]+)\?host=([^&#]+)(?:&publish=([^&#]+))?$/.exec(value);
	if (!match) throw new Error("the opener link must name one open or attach verb, id and host, and at most one port to publish");
	let fields;
	try { fields = sandboxOpenFields({ verb: match[1], id: decodeURIComponent(match[2]), host: decodeURIComponent(match[3]), ...(match[4] === undefined ? {} : { publish: decodeURIComponent(match[4]) }) }); }
	catch (error) { throw new Error(error instanceof URIError ? "the opener link has invalid encoding" : error.message); }
	if (sandboxOpenUrl(fields) !== value) throw new Error("the opener link is not canonical");
	return fields;
}
