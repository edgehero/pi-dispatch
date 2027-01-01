/**
 * THE SHIPPED EGRESS PROXY'S STATE, read one way by `up` and `doctor` on the docker venue (issue #453, gate rounds 1
 * and 2).
 *
 * Two questions, both answered from one `docker inspect`:
 *   - RUNNING is `{{.State.Status}}` === "running". Measured on Docker Engine 29.8.1: a paused container reads
 *     `paused` with `.State.Running` TRUE, and one a restart policy is cycling reads `restarting` with `.State.Running`
 *     TRUE (39 of 40 samples); Podman reports a paused one `paused` with Running false and one between restarts
 *     `stopped` (4.9.3 and 5.8.1). Only the status word tells them from a proxy that carries traffic.
 *   - CURRENT: a container of the shipped name made from another image (an older squid digest), with another
 *     entrypoint or command, or with other files mounted, is not the proxy this deployment ships, and `docker start`
 *     of it, or a "present" that leaves it running, keeps that policy. Compared: the image's digest, the entrypoint and
 *     command against the pinned image's own (read from its registry config, identical on every platform in the
 *     manifest list), and the mounts: the two bind sources against this folder's `deploy/egress-proxy.conf` and
 *     `egress-allowlist.conf`, the image's two anonymous volumes allowed, anything else stale. A third bind, of
 *     `model-endpoints.conf` (issue #503), must be this folder's file when it is there. When it is not there, the proxy
 *     is still current (one made before #503 mounts two files) unless this folder's rules `include` the file: squid
 *     refuses to start without it, so that proxy's next restart would crash-loop. That is the one rule, and it is the
 *     only thing that makes a missing third mount drift. Endpoints declared under rules without the include are NOT
 *     drift: replacing the proxy would cut every tunnel and change nothing, since its rules still lack the include.
 *     That state is the rules refresh's to fix, and `up`, `doctor` and `egress render` name it alike
 *     (`rulesPredateEndpointsLine` in egress-cli.mjs). Issue #918's two folders follow the same rule: compared when
 *     they are mounted, and their absence is drift only when this folder's rules include `private-endpoints.conf`.
 *
 * MEASURED (Docker Engine 29.8.1, compose 5.5.1, rootful, gate round 2; pinned in egress-proxy-state.test.mjs): a proxy
 * made by `docker compose --profile egress up -d` and one made by `up`'s argv carry the pinned reference exactly as
 * written, the image's own entrypoint and command, the two binds and the image's two anonymous volumes; a folder
 * reached through a symlink is reported by the symlink's path, which the realpath below makes the same folder.
 *
 * THE MOUNTS ARE COMPARED WHERE THEY CAN BE. A runtime that reports a source as a path of its own VM (Docker Desktop's
 * `/host_mnt/...` and `/run/desktop/mnt/host/...`, not measured here) gives sources nothing here can resolve, and
 * calling that proxy stale would have doctor fail forever and `up --yes` remove a healthy proxy on every run. So a
 * source under one of those prefixes, or any unresolvable source on a macOS or Windows host, makes the mount
 * comparison UNKNOWN, said as such and never the ground for a removal. On a Linux host an unresolvable source is gone,
 * and that proxy is stale. The image, entrypoint and command are compared either way.
 *
 * Only the SHIPPED name is judged current or stale: a container `PI_EGRESS_PROXY` names is the operator's own.
 */
import { resolve } from "node:path";
import { RESIDENT_NAME_PREFIX, isResidentNamespace } from "./container-names.mjs";

/** The pinned squid, as `deploy/docker-compose.yml` and `up`'s run argv name it (a test binds the three). */
export const EGRESS_PROXY_IMAGE = "ubuntu/squid@sha256:6a097f68bae708cedbabd6188d68c7e2e7a38cedd05a176e1cc0ba29e3bbe029";

/**
 * The pinned image's own entrypoint and command, and its anonymous volumes, from its registry config (read on
 * 2026-09-27 for every linux platform in the manifest list: amd64, arm64, ppc64le, s390x, all identical). Neither
 * compose nor `up` sets either, so a container made by them carries these.
 */
export const EGRESS_PROXY_ENTRYPOINT = Object.freeze(["entrypoint.sh"]);
export const EGRESS_PROXY_CMD = Object.freeze(["-f", "/etc/squid/squid.conf", "-NYC"]);
const IMAGE_VOLUMES = Object.freeze(["/var/log/squid", "/var/spool/squid"]);

/** Where Docker Desktop reports a bind source from its own VM (not measured here; the documented shapes). */
const VM_PREFIXES = Object.freeze(["/host_mnt/", "/run/desktop/mnt/host/"]);

/**
 * The inspect format both callers use: one JSON object, so no field can be split on a separator a path might hold.
 * `health` is doctor's advisory line; the rest is this module's.
 */
export const PROXY_STATE_FORMAT =
	'--format={"status":{{json .State.Status}},"health":{{if .State.Health}}{{json .State.Health.Status}}{{else}}"none"{{end}},"image":{{json .Config.Image}},"entrypoint":{{json .Config.Entrypoint}},"cmd":{{json .Config.Cmd}},"mounts":{{json .Mounts}},"tmpfs":{{json .HostConfig.Tmpfs}},"networks":{{json .NetworkSettings.Networks}}}';

/** Where the proxy's files are mounted inside it (compose's and `up`'s mounts alike). */
const SQUID_CONF = "/etc/squid/squid.conf";
export const ALLOWLIST_TARGET = "/etc/pi-dispatch/allowlist.conf";
/** The declared model endpoints' rules (issue #503), the path the shipped rules `include`. */
export const MODEL_ENDPOINTS_TARGET = "/etc/pi-dispatch/model-endpoints.conf";

/**
 * The private endpoints' folders (issue #918, DES-PRIVATE-ENDPOINT-GRANTS), named HERE, beside the proxy's other mounts,
 * because this module is the one that judges them and it imports nothing of this project's (the console's setup path
 * imports it). `private-endpoints.mjs` re-exports them.
 *
 *   - `egress-private/`, mounted read-only at `PRIVATE_DIR_TARGET`: the rendered `private-endpoints.conf` the rules
 *     include, and the shipped grant helper `endpoint-grant` that include runs. A DIRECTORY mount, so the include can
 *     be written by rename (a single-file mount holds the old inode, the trap #503's in-place write exists for).
 *   - `egress-grants/<venue>/`, mounted read-only at `GRANTS_TARGET` in that runtime's proxy: the grants the worker
 *     writes, one file per address. Per runtime because `PI_BACKENDS=local,podman` runs two proxies and two address
 *     allocators against one folder, and an address is unique within one daemon only.
 */
export const PRIVATE_DIR_NAME = "egress-private";
export const PRIVATE_INCLUDE_NAME = "private-endpoints.conf";
export const GRANT_HELPER_NAME = "endpoint-grant";
export const GRANTS_DIR_NAME = "egress-grants";
export const GRANT_VENUES = Object.freeze(["local", "podman"]);
export const PRIVATE_DIR_TARGET = "/etc/pi-dispatch/private";
export const PRIVATE_INCLUDE_TARGET = `${PRIVATE_DIR_TARGET}/${PRIVATE_INCLUDE_NAME}`;
export const GRANT_HELPER_TARGET = `${PRIVATE_DIR_TARGET}/${GRANT_HELPER_NAME}`;
export const GRANTS_TARGET = "/etc/pi-dispatch/grants";

/**
 * Issue #1416: the blocklist, `egress-blocklist.conf` in the deployment folder, a file mounted like the allowlist and
 * written in place for its reason (a file mount holds the inode); and the refusal log, one file on a tmpfs of its own
 * inside the proxy, so what a job asked for never touches this host's disk and a flood ends at the tmpfs' size.
 */
export const BLOCKLIST_NAME = "egress-blocklist.conf";
export const BLOCKLIST_TARGET = "/etc/pi-dispatch/blocklist.conf";
export const REFUSAL_LOG_DIR = "/var/log/pi-egress";
export const REFUSAL_LOG_PATH = `${REFUSAL_LOG_DIR}/refused.log`;
/** Issue #1876: what a job with any site asked for and no list names, beside it. */
export const REACHED_LOG_PATH = `${REFUSAL_LOG_DIR}/reached.log`;
/** The tmpfs as every shipped way of starting the proxy spells it: 8 MB, writable by squid's own user. */
export const REFUSAL_LOG_TMPFS = `${REFUSAL_LOG_DIR}:rw,size=8m,mode=1777`;

/**
 * Whether a copy of the proxy's rules `include`s the model endpoints' file (issue #503): an uncommented include line
 * naming exactly that path. A copy from before #503 does not, and a proxy started on it needs no third mount.
 */
export function rulesIncludeEndpoints(text) {
	return includesPath(text, MODEL_ENDPOINTS_TARGET);
}

/**
 * Whether a copy of the proxy's rules `include`s the private endpoints' file (issue #918), which lives in the folder
 * mounted at `PRIVATE_DIR_TARGET`, beside the grant helper it runs. A copy from before #918 does not, and a proxy
 * started on it needs neither of the two folders #918 mounts.
 */
export function rulesIncludePrivate(text) {
	return includesPath(text, PRIVATE_INCLUDE_TARGET);
}

/** A copy of the rules as squid reads its lines: no comment, no blank line, inner whitespace as one space. */
function directivesOf(text) {
	return String(text ?? "").split(/\r?\n/).map((line) => line.replace(/^\s*#.*$/, "").trim().replace(/\s+/g, " ")).filter((line) => line !== "");
}

/**
 * The rules' decisions, in order (issue #1416): every `http_access` and `include` line, and the ACLs the job's lists and
 * the blocklist are read by, with this host's own addresses and the refusal log's lines. The ORDER is what makes a block win and what keeps an unlisted name from being resolved, so
 * a copy is held to the whole list and never to the presence of one line.
 */
const LIST_DIRECTIVES = /^(?:http_access |include |external_acl_type |logformat |access_log |logfile_rotate |tcp_outgoing_address |acl (?:allowed|blocked|job_clear|job_host|job_any|own_network|known_address|mark_any|any_site|SSL_ports|Safe_ports|CONNECT|to_host_local|refused) )/;
export const LIST_RULES = Object.freeze([
	`acl allowed dstdomain -n "${ALLOWLIST_TARGET}"`,
	"acl SSL_ports port 443",
	"acl Safe_ports port 80",
	"acl CONNECT method CONNECT",
	"acl to_host_local dst 127.0.0.0/8 0.0.0.0/32 169.254.0.0/16 10.0.2.2/32 ::1 ::/128 fe80::/10",
	"logformat pirefused %tS %>la %rm %>rd %>rP %Ss/%03>Hs",
	"acl refused http_status 403",
	`access_log stdio:${REFUSAL_LOG_PATH} logformat=pirefused on-error=drop refused`,
	"logfile_rotate 0",
	`acl blocked dstdomain -n "${BLOCKLIST_TARGET}"`,
	`external_acl_type pi_job ttl=0 negative_ttl=0 cache=0 children-startup=0 children-max=8 queue-size=1024 %>la %DST ${GRANT_HELPER_TARGET}`,
	"acl job_clear external pi_job pass",
	"acl job_host external pi_job jobhost",
	"http_access deny blocked",
	"http_access deny !job_clear",
	"http_access deny allowed to_host_local",
	`include ${PRIVATE_INCLUDE_TARGET}`,
	`include ${MODEL_ENDPOINTS_TARGET}`,
	"http_access deny CONNECT !SSL_ports",
	"http_access allow CONNECT allowed",
	"http_access deny !Safe_ports !CONNECT",
	"http_access allow allowed",
	"http_access deny !job_host",
	"http_access deny to_host_local",
	"http_access allow CONNECT SSL_ports",
	"http_access allow !CONNECT Safe_ports",
	"http_access deny all",
]);

const ANY_SITE_ACLS = Object.freeze([
	"acl job_any external pi_job anysite",
	"acl own_network dst 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 168.63.129.16/32 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/3",
	"acl own_network dst ::/96 ::ffff:0:0:0/96 64:ff9b::/32 100::/8 200::/7 400::/6 800::/5 1000::/4 2001::/23 2001:db8::/32 2002::/16 3fff::/20 4000::/2 8000::/1",
	"acl known_address dst 0.0.0.0/0 ::/0",
	"acl mark_any annotate_transaction pi_any=1",
	"acl any_site note pi_any 1",
	`access_log stdio:${REACHED_LOG_PATH} logformat=pirefused on-error=drop any_site`,
]);
/** The rules of issue #1876: those of the lists, with a job of a project that has any site, its bound on every address and on every connection. */
export const ANY_SITE_RULES = Object.freeze([
	...LIST_RULES.flatMap((line) => {
		if (line === "acl job_host external pi_job jobhost") return [line, ...ANY_SITE_ACLS];
		if (line === "http_access deny !job_host") return ["http_access deny !job_host !job_any"];
		return line === "http_access deny to_host_local" ? [line, "http_access deny !job_host mark_any own_network"] : [line];
	}),
	"tcp_outgoing_address 127.0.0.1 any_site own_network",
	"tcp_outgoing_address ::1 any_site own_network",
	"tcp_outgoing_address 127.0.0.1 any_site !known_address",
	"tcp_outgoing_address ::1 any_site !known_address",
]);

/**
 * Whether a copy of the rules enforces the lists (issue #1416): its deciding lines are exactly the shipped ones, in
 * order. Any other copy, one from before #1416 or one an operator changed, is not PROVED to, and a job whose lists it
 * would have to hold is refused before anything is spent (`egress-lists-unenforced`). A copy from before any site (issue #1876)
 * holds them as it did. Which address a connection leaves from says nothing of who may connect, so an operator's own
 * `tcp_outgoing_address` is no reason to doubt the lists; any site is held by such lines, and is not given beside one.
 */
export function rulesHoldLists(text) {
	const [found, newest] = [decidingLinesOf(text), ANY_SITE_RULES].map((lines) => lines.filter((line) => !line.startsWith("tcp_outgoing_address ")));
	return sameLines(found, LIST_RULES) || sameLines(found, newest);
}

/** Whether a copy of the rules can open any site for one job and hold it to the public internet (issue #1876), by the same measure. */
export function rulesHoldAnySite(text) {
	return sameLines(decidingLinesOf(text), ANY_SITE_RULES);
}

const decidingLinesOf = (text) => directivesOf(text).filter((line) => LIST_DIRECTIVES.test(line));
const sameLines = (found, rules) => found.length === rules.length && found.every((line, i) => line === rules[i]);

/** Whether a copy of the rules reads the blocklist, whose file must then be mounted: without it squid starts and blocks nothing (measured). */
export function rulesReadBlocklist(text) {
	return directivesOf(text).some((line) => line.startsWith("acl ") && line.includes(`"${BLOCKLIST_TARGET}"`));
}

/** Whether a copy of the rules writes the refusal log. */
export function rulesLogRefusals(text) {
	return directivesOf(text).some((line) => line.startsWith("access_log ") && line.includes(REFUSAL_LOG_PATH));
}

function includesPath(text, path) {
	return new RegExp(`^[ \\t]*include[ \\t]+${path.replace(/[.]/g, "\\.")}[ \\t]*$`, "m").test(String(text ?? ""));
}

/**
 * `{ status, health, image, entrypoint, cmd, mounts, tmpfs, networks }` from `PROXY_STATE_FORMAT`'s stdout, or null when
 * it is not that shape. `mounts` is the list as `[{ type, source, destination }]`, `tmpfs` the paths a tmpfs is mounted at
 * (null where the runtime did not say), `networks` the attached names.
 */
export function parseProxyState(stdout) {
	let body;
	try {
		body = JSON.parse(String(stdout ?? "").trim());
	} catch {
		return null;
	}
	if (!body || typeof body !== "object" || typeof body.status !== "string" || !/^[a-z]{1,20}$/.test(body.status)) return null;
	// An argv as a list. Podman 4.9.3's native inspect renders `.Config.Entrypoint` as a STRING (`"entrypoint.sh"`, and
	// `""` for none; measured, gate round 3), where Docker Engine 29.8.1 and Podman 5.8.1 (native and through its Docker
	// API) render a list; docker renders none as `null`. Each is normalised, so a correctly shipped proxy never reads
	// stale on the runtime's spelling.
	const strings = (v) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? v : typeof v === "string" ? (v === "" ? [] : [v]) : v === null || v === undefined ? [] : null);
	return {
		status: body.status,
		// Podman's Docker API answers "" where docker's template says "none" (measured, 5.8.1): both are "no healthcheck".
		health: typeof body.health === "string" && body.health !== "" ? body.health : "none",
		image: typeof body.image === "string" ? body.image : "",
		entrypoint: strings(body.entrypoint),
		cmd: strings(body.cmd),
		mounts: (Array.isArray(body.mounts) ? body.mounts : []).filter((m) => m && typeof m === "object").map((m) => ({ type: String(m.Type ?? ""), source: String(m.Source ?? ""), destination: String(m.Destination ?? "") })),
		tmpfs: body.tmpfs !== null && typeof body.tmpfs === "object" && !Array.isArray(body.tmpfs) ? Object.keys(body.tmpfs) : body.tmpfs === null ? [] : null,
		networks: body.networks && typeof body.networks === "object" ? Object.keys(body.networks) : [],
	};
}

/** The digest an image reference pins, or null. */
function digestOf(image) {
	return /@(sha256:[0-9a-f]{64})$/.exec(String(image ?? ""))?.[1] ?? null;
}

const sameList = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * What makes a container of the shipped name not this deployment's proxy, as `{ drift, unknown }`: `drift` the
 * sentences that make it stale, `unknown` why the mounts could not be compared here (null when they were).
 * `realpath` throws for a path that does not resolve on this host. `compareMounts: false` judges the image, entrypoint and
 * command alone, for a caller that does not know which folder the service uses. `platform` decides whether a source
 * that does not resolve can be a path of the runtime's own VM (below). `rulesInclude` (this folder's rules include the
 * model endpoints' file, `rulesIncludeEndpoints`) makes an absent third mount drift (issue #503); without it, a proxy
 * mounting the two files is current, as every proxy made before #503 does. `rulesIncludePrivate` does the same for the
 * two folders issue #918 mounts (`rulesIncludePrivate`): the private endpoints' folder and THIS runtime's grant folder,
 * `grantsVenue` (`local` for the Docker proxy, `podman` for the rootless one), since an address is unique within one
 * daemon only. `rulesReadBlocklist` does it for the two mounts of issue #1416: the blocklist, without which
 * squid starts and blocks nothing (measured), and the tmpfs its refusal log is on. `outOfDate` is true when missing mounts that the rules need are the ONLY
 * drift: the proxy is this folder's, made before #503, #918 or #1416.
 */
export function shippedProxyDrift(state, { cwd, realpath = (p) => p, compareMounts = true, platform = "linux", rulesInclude = false, rulesIncludePrivate = false, rulesReadBlocklist = false, grantsVenue = "local" }) {
	const drift = [];
	if (digestOf(state.image) !== digestOf(EGRESS_PROXY_IMAGE)) drift.push(`it was created from ${state.image || "an unnamed image"}, not the pinned ${EGRESS_PROXY_IMAGE}`);
	if (!sameList(state.entrypoint, EGRESS_PROXY_ENTRYPOINT)) drift.push(`its entrypoint is ${JSON.stringify(state.entrypoint)}, not the image's ${JSON.stringify(EGRESS_PROXY_ENTRYPOINT)}`);
	if (!sameList(state.cmd, EGRESS_PROXY_CMD)) drift.push(`its command is ${JSON.stringify(state.cmd)}, not the image's ${JSON.stringify(EGRESS_PROXY_CMD)}`);
	if (!compareMounts) return { drift, unknown: null };
	const binds = state.mounts.filter((m) => m.type === "bind");
	const resolves = (source) => {
		try {
			realpath(source);
			return true;
		} catch {
			return false;
		}
	};
	// UNKNOWN only where a source can be a path of the runtime's own VM: under a VM prefix Docker Desktop is known to use,
	// or on a macOS or Windows host, where every Linux daemon runs in a VM (gate round 3's simple rule). On a Linux host a
	// source that does not resolve is simply gone (its folder deleted, say), and a proxy mounting nothing real is stale.
	// EACH BIND ON ITS OWN (round-cap re-review): an unknown one is unknown for itself, and the other expected bind and
	// every extra mount are still compared; a caller refuses a removal only while an EXPECTED bind is unknown.
	const vmPath = (source) => VM_PREFIXES.some((prefix) => source.startsWith(prefix)) || platform === "darwin" || platform === "win32";
	const expected = { [SQUID_CONF]: resolve(cwd, "deploy/egress-proxy.conf"), [ALLOWLIST_TARGET]: resolve(cwd, "egress-allowlist.conf") };
	const same = (source, want) => {
		try {
			return source === want || realpath(source) === realpath(want);
		} catch {
			return false;
		}
	};
	// The third bind (issue #503): compared like the two when it is there; its absence is drift only when it is needed.
	const endpointsWant = resolve(cwd, "model-endpoints.conf");
	const endpointsBind = binds.find((m) => m.destination === MODEL_ENDPOINTS_TARGET);
	if (endpointsBind) expected[MODEL_ENDPOINTS_TARGET] = endpointsWant;
	let includeMissing = 0;
	if (!endpointsBind && rulesInclude) {
		includeMissing += 1;
		drift.push(`nothing is mounted at ${MODEL_ENDPOINTS_TARGET}, where ${endpointsWant} belongs: this folder's rules include it, and squid will not start again without it`);
	}
	// Issue #918's two folders, the same way: compared when they are there, and missing only when the rules need them.
	const privateWants = {
		[PRIVATE_DIR_TARGET]: [resolve(cwd, PRIVATE_DIR_NAME), "this folder's rules include its private-endpoints.conf, and squid will not start again without it"],
		[GRANTS_TARGET]: [resolve(cwd, GRANTS_DIR_NAME, grantsVenue), "the private endpoints' grant helper reads the worker's grants there, and without it no job is ever granted one"],
	};
	for (const [destination, [want, why]] of Object.entries(privateWants)) {
		if (binds.some((m) => m.destination === destination)) expected[destination] = want;
		else if (rulesIncludePrivate) {
			includeMissing += 1;
			drift.push(`nothing is mounted at ${destination}, where ${want} belongs: ${why}`);
		}
	}
	// Issue #1416: the blocklist, and the tmpfs of the refusal log.
	if (binds.some((m) => m.destination === BLOCKLIST_TARGET)) expected[BLOCKLIST_TARGET] = resolve(cwd, BLOCKLIST_NAME);
	else if (rulesReadBlocklist) {
		includeMissing += 1;
		drift.push(`nothing is mounted at ${BLOCKLIST_TARGET}, where ${resolve(cwd, BLOCKLIST_NAME)} belongs: this folder's rules read it, and without it squid blocks nothing`);
	}
	if (rulesReadBlocklist && Array.isArray(state.tmpfs) && !state.tmpfs.includes(REFUSAL_LOG_DIR)) {
		includeMissing += 1;
		drift.push(`no tmpfs is mounted at ${REFUSAL_LOG_DIR}, so what it refuses is not recorded`);
	}
	const unknownSources = [];
	for (const [destination, want] of Object.entries(expected)) {
		const bind = binds.find((m) => m.destination === destination);
		if (!bind) drift.push(`nothing is mounted at ${destination}, where ${want} belongs`);
		else if (!resolves(bind.source) && vmPath(bind.source)) unknownSources.push(bind.source);
		else if (!resolves(bind.source)) drift.push(`its ${destination} is ${bind.source}, which does not exist on this host`);
		else if (!same(bind.source, want)) drift.push(`its ${destination} is ${bind.source}, not ${want}`);
	}
	for (const m of state.mounts) {
		if (m.type === "bind" && Object.hasOwn(expected, m.destination)) continue;
		if (m.type === "volume" && IMAGE_VOLUMES.includes(m.destination)) continue;
		if (m.type === "tmpfs" && m.destination === REFUSAL_LOG_DIR) continue;
		drift.push(`it has a ${m.type || "mount"} at ${m.destination} (from ${m.source || "nowhere named"}) that the shipped proxy does not`);
	}
	const unknown = unknownSources.length > 0 ? `${unknownSources.join(", ")} ${unknownSources.length === 1 ? "is a path" : "are paths"} this host cannot resolve (the runtime's own VM's, as Docker Desktop reports its sources), so ${unknownSources.length === 1 ? "that mount cannot" : "those mounts cannot"} be compared from here` : null;
	// `outOfDate` only when true, so a current proxy's judgement keeps its two-key shape.
	return includeMissing > 0 && drift.length === includeMissing && unknown === null ? { drift, unknown, outOfDate: true } : { drift, unknown };
}

/**
 * The job, sandbox and resident networks attached to the proxy, which a removal would cut off (issue #453, gate round 2).
 * A resident's (`pi-resident-<name>-net`, issue #1136) is among them, so `up` and the console's `setup-egress-start` see
 * that removing the proxy cuts a running resident off too.
 */
export function jobNetworksOf(state) {
	return state.networks.filter((n) => n.startsWith("pi-job-") || n.startsWith("pi-sandbox-") || n.startsWith(RESIDENT_NAME_PREFIX));
}

/**
 * The resident networks attached to the proxy (issue #1136). A job ends by itself and a person can wait for it, so
 * `up` offers to replace a proxy that jobs use after a question; a resident never ends by itself, so `up` refuses to
 * replace one under a resident at all and says how to stop it first (`pi-dispatch pause`, which stops every resident).
 */
export function residentNetworksOf(state) {
	return state.networks.filter(isResidentNamespace);
}
