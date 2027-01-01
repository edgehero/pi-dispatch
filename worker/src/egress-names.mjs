/**
 * The host names of the egress lists, and the lists themselves as the files hold them (issue #1416,
 * INT-EGRESS-POLICY-CONTRACT). A project's `egress: { allow, block }` (projects.json) and an automation's
 * `run.egress: { allow }` (triggers.json) are read here, and so is every name a person adds from the console, so the
 * files, the pages and the proxy's own lists cannot come to disagree on what a name is.
 *
 * A name is a host name, or with a leading dot that domain and every name under it: no address, no port, no path, no
 * scheme and no `*`. The proxy opens it on port 443, and on 80 for plain HTTP, and on nothing else.
 *
 * It imports nothing, so the files' readers and the record module's graph can use it.
 */
/** The lists of a job that has none: what it reaches is everyone's, and no file is written for it. */
export const NO_LISTS = Object.freeze({ allow: Object.freeze([]), block: Object.freeze([]) });

/** Whether a job has any list of its own. */
export function hasLists(lists) {
	return (lists?.allow?.length ?? 0) > 0 || (lists?.block?.length ?? 0) > 0;
}

/** Whether the lists say that the job may reach any public site (issue #1876): its project's switch, and no list of hosts. */
export function hasAnySite(lists) {
	return lists?.anySite === true;
}

/** The same lists with that switch off: what a job has behind a proxy that cannot hold it to the public internet. */
export function withoutAnySite(lists) {
	const { anySite: _off, ...rest } = lists;
	return rest;
}

/** `config.mjs`'s `configError`, spelled here as `money.mjs` does: that module reads files and starts processes. */
function configError(message) {
	return Object.assign(new Error(message), { piDispatchConfig: true });
}

/** The most hosts one project allows, one project blocks, and one automation allows. */
export const EGRESS_LIST_MAX = 32;

const LABEL = "[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?";
const NAME = new RegExp(`^\\.?${LABEL}(?:\\.${LABEL})*$`);
/** This machine, as a container names it. What listens there is a private endpoint, with a port and a grant of its own. */
const OWN_MACHINE = Object.freeze(["localhost", "host.docker.internal", "gateway.docker.internal", "host.containers.internal"]);

/**
 * Why `text` cannot stand in a list, in words that never repeat it (it may be a refused request's host), or null. `list`
 * is `allow` or `block`: a block may name a whole top level (`.zip`), and an allow may not, nor a name of this machine.
 */
export function egressNameProblem(text, { list = "allow" } = {}) {
	if (typeof text !== "string" || text === "") return "a host name is missing";
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /[/?#@]/.test(text)) return "write the host name alone, without a scheme or a path";
	if (text.includes("*")) return "write a leading dot instead of *: .example.com is example.com and every name under it";
	if (/^\[|^[0-9a-f]*:[0-9a-f:.]*:/i.test(text)) return "an address is not a name: a machine on your own network is a private endpoint";
	if (text.includes(":")) return "write the host name without a port: a list opens port 443, and 80 for plain HTTP";
	if (/[^\x21-\x7e]/.test(text)) return "write the name in plain ASCII, without blanks (an international name in its xn-- form)";
	const name = text.toLowerCase();
	const bare = name.replace(/^\./, "");
	if (bare.length > 253 || !NAME.test(name)) return "that is not a host name";
	const last = bare.slice(bare.lastIndexOf(".") + 1);
	// `10.0.0.7`, `0x7f.1` and `2130706433` are all addresses to a resolver.
	if (/^(?:[0-9]+|0x[0-9a-f]*)$/.test(last)) return "an address is not a name: a machine on your own network is a private endpoint";
	if (list !== "allow") return null;
	if (!bare.includes(".")) return name.startsWith(".") ? "that would allow a whole top level" : "a name without a dot is a machine on your own network, which is a private endpoint";
	if (bare.endsWith(".localhost") || OWN_MACHINE.some((own) => own === bare || (name.startsWith(".") && own.endsWith(name)))) return "that is this machine, which is a private endpoint";
	return null;
}

/** One list of a file, checked and lowercased, each name once, or a refusal that names where it sits. */
function namesOf(raw, at, list, path) {
	if (!Array.isArray(raw) || raw.length === 0) throw configError(`${at}.${list} must be a list of host names when present, and is left out when there are none: ${path}`);
	if (raw.length > EGRESS_LIST_MAX) throw configError(`${at}.${list} holds ${raw.length} names, more than ${EGRESS_LIST_MAX}: ${path}`);
	const names = [];
	raw.forEach((text, i) => {
		const why = egressNameProblem(text, { list });
		if (why !== null) throw configError(`${at}.${list}[${i}]: ${why}: ${path}`);
		const name = text.toLowerCase();
		if (names.includes(name)) throw configError(`${at}.${list}[${i}]: ${name} is in the list twice: ${path}`);
		names.push(name);
	});
	return Object.freeze(names);
}

/**
 * An `egress` block as a file holds it, `{ allow?, block? }`, checked: `lists` names what this block takes (`["allow"]` for
 * an automation, whose blocks are its project's). Any other key refuses the file, since a dropped one reads as though it
 * held; so does a block with nothing in it.
 */
export function parseEgressBlock(raw, at, path, { lists = ["allow", "block"] } = {}) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw configError(`${at} must be an object holding ${lists.join(" or ")}: ${path}`);
	for (const key of Object.keys(raw)) {
		if (!lists.includes(key)) throw configError(`${at}: ${JSON.stringify(key).slice(0, 40)} is not one of its lists (it takes ${lists.join(" and ")}${key === "block" ? "; an automation cannot block, its project can" : ""}): ${path}`);
	}
	const out = {};
	for (const list of lists) if (raw[list] !== undefined) out[list] = namesOf(raw[list], at, list, path);
	if (Object.keys(out).length === 0) throw configError(`${at} holds no host: leave it out: ${path}`);
	return Object.freeze(out);
}

/** An `egress` block as a writer stores it, or undefined where it holds nothing. */
export function storedEgress(block) {
	const out = {};
	for (const list of ["allow", "block"]) if (Array.isArray(block?.[list]) && block[list].length > 0) out[list] = [...block[list]];
	return Object.keys(out).length === 0 ? undefined : out;
}

/** Whether `key` is a miss of `egress`: refused rather than dropped, since the file would read as though its lists held. */
export function isEgressNearMiss(key) {
	if (key === "egress") return false;
	return ["egress", "egres", "eggress", "egresslist", "egresslists", "egressallow", "egressblock", "egressallowlist", "egressblocklist"].includes(String(key).normalize("NFKC").replace(/[^a-z0-9]/gi, "").toLowerCase());
}

/**
 * A project's `anySite` (issue #1876, REQ-EGRESS-ANY-SITE): that its jobs may reach every public site nobody blocks. There is no "off"
 * to write: a project without the field has it off. `{ since, by }` is when it was turned on and by whom, as the console wrote it, and
 * both may be left out by hand. Anything else refuses the file, so that no typing error is ever read as "on".
 */
export function parseAnySite(raw, at, path) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw configError(`${at} must be an object, {} or with "since" and "by" in it; leave it out to keep it off: ${path}`);
	for (const key of Object.keys(raw)) if (key !== "since" && key !== "by") throw configError(`${at}: ${JSON.stringify(key).slice(0, 40)} is not one of its fields (it takes since and by): ${path}`);
	if (raw.since !== undefined && (typeof raw.since !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(raw.since) || Number.isNaN(Date.parse(raw.since)))) throw configError(`${at}: since must be a time in UTC, as 2027-01-01T12:00:00Z: ${path}`);
	if (raw.by !== undefined && (typeof raw.by !== "string" || raw.by.trim() === "" || raw.by.length > 128 || /[\u0000-\u001f\u007f]/.test(raw.by))) throw configError(`${at}: by must be a name of 1 to 128 characters with no control characters: ${path}`);
	return Object.freeze({ ...(raw.since !== undefined && { since: raw.since }), ...(raw.by !== undefined && { by: raw.by }) });
}

/** `anySite` as a writer stores it, or undefined where it is off. */
export function storedAnySite(field) {
	return field === undefined || field === null ? undefined : { ...(field.since !== undefined && { since: field.since }), ...(field.by !== undefined && { by: field.by }) };
}

/** Whether `key` is a miss of `anySite`. */
export function isAnySiteNearMiss(key) {
	if (key === "anySite") return false;
	return ["anysite", "anysites", "allsites", "anyhost", "egressany", "egressanysite"].includes(String(key).normalize("NFKC").replace(/[^a-z0-9]/gi, "").toLowerCase());
}

/** Whether a list holds `host`: the name itself, or a leading-dot entry for it or for a name above it. */
export function egressListed(names, host) {
	const name = String(host ?? "").toLowerCase();
	return (Array.isArray(names) ? names : []).find((entry) => (entry.startsWith(".") ? name === entry.slice(1) || name.endsWith(entry) : name === entry)) ?? null;
}

/** The entry of `entries` that covers `name` (a host, or a leading-dot name with everything under it), or null. */
export function coveringEntry(entries, name) {
	return name.startsWith(".") ? (entries.find((entry) => entry === name || (entry.startsWith(".") && name.endsWith(entry))) ?? null) : egressListed(entries, name);
}
