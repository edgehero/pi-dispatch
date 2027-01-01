/**
 * What a machine can be asked to do about itself (issue #1361, INT-HOST-REQUESTS): the wire of the eight operations a person
 * asks of one machine's worker. Each is a host request as every other: a plan that only looks, its 64-hex digest, and an apply
 * bound to it. The states, reasons and effects are `setup-contract.mjs`'s one list; this file holds the shapes alone.
 *
 *   rename         `{ to }`. The machine takes another name (`machine-rename.mjs`).
 *   retire         `{ jobs, deadlineMin }`. The machine leaves the fleet for good (`machine-retire.mjs`); `jobs` says what
 *                  becomes of the ones waiting on its own queue: `none` (there may be none) or `move` to the machines that can run
 *                  them. One that only this machine may run, or that must not run, is cancelled first, as any job is.
 *   image-pull     `{ release }`. The official job image of one published pi-dispatch release, its name fixed in code.
 *   proxy-reload   `{}`. The egress proxy reads its rules and lists again; no open connection ends.
 *   proxy-rules    `{}`. The rules this release ships replace this folder's copy, the operator's own lines kept, and the proxy
 *                  starts again, which ends the tunnels of the jobs that run.
 *   service-log    `{ service }`. The end of the worker's log, scrubbed; its answer is kept apart for two minutes.
 *   venue-check    `{ venue }`. Doctor's live check of one venue.
 *   agent-try      `{ agent }`. The trial of an agent that is not pi (issue #1320), by its name in this release's own table.
 *   metrics-timer  `{ on, everyMin }`. The timer that runs `pi-dispatch metrics --out` turned on or off.
 *
 * Issue #1362, what a person manages on one machine (`machine-manage.mjs`, `forge-connect.mjs`):
 *
 *   settings-read  `{}`. Its own `.env` and settings.json; a secret is named as set. Kept apart, as a log is.
 *   bundle-try     `{ bundle }`. One secret bundle asked of its resolver there: the names it gives, never a value. Kept apart.
 *   updates-look   `{}`. The daily look for newer packages, now.
 *   global-files   `{}`. The persona, the skills and the model providers every job there gets. Kept apart.
 *   global-write   `{ file, name, was, becomes }`, the digests of the text it had (null: none) and of the one it gets (null: taken
 *                  away); the apply its text too, which must be that one. Kept apart: it carries the file.
 *   mcp-servers    `{ set, remove }` (issue #1323). Entries put in the console's own list of MCP servers there, by name, and names
 *                  taken out of it. An entry holds a token's variable, never a token.
 *   endpoint-set   `{ list, id, endpoint }`. One model server or private device of that machine declared, changed, or taken away
 *                  (`endpoint` null), with the proxy's rules made again.
 *   forge-connect  `{ forge, url, botId, sealed }`. A forge's address, and its token and webhook secret sealed, with the apply alone.
 *   valkey-own     `{ user, sealed }` (issue #1762). A password of its own for Valkey, sealed, with the apply alone (`valkey-own.mjs`).
 *   issue-writers  `{ repos }` (issue #1876). Who may write an issue in each of these repositories, read from their forges. The plan is the
 *                  answer: there is nothing to apply.
 *
 * A PERSON'S CONFIRM. An apply of any of these carries `confirm: { at, name }`: when a person confirmed, and the machine's name as
 * they saw it. A plan may not carry it, and the worker refuses an apply without one, one for another machine or an old one
 * (`not-confirmed`). It is no signature: whoever can write to Valkey can write it too (OQ-063 says what that gains). It keeps
 * out what only passes a plan on: a replayed apply, a tool or an older console that never asked a person.
 */
import { createHash } from "node:crypto";
import { TRIAL_AGENT_NAMES } from "./agent-trial-record.mjs";
import { ISSUE_WRITERS, ISSUE_WRITERS_MAX, writersRepo } from "./issue-writers.mjs";
import { MCP_SERVER_NAME_RE } from "./mcp-config.mjs";
import { sealedShape } from "./seal-shape.mjs";

export const MACHINE_OPERATIONS = Object.freeze(["rename", "retire", "image-pull", "proxy-reload", "proxy-rules", "service-log", "venue-check", "agent-try", "metrics-timer", "settings-read", "bundle-try", "updates-look", "global-files", "global-write", "mcp-servers", "endpoint-set", "forge-connect", "valkey-own", "issue-writers"]);
/** Those that only look: they go on beside whatever else runs there. */
export const MACHINE_LOOKS = Object.freeze(["service-log", "settings-read", "bundle-try", "global-files", "issue-writers"]);
/** Those whose answer or whose apply is kept apart and out of a job (`keptApart`, host-requests.mjs). */
export const MACHINE_KEPT_APART = Object.freeze([...MACHINE_LOOKS.filter((op) => op !== "issue-writers"), "global-write"]);
export const GLOBAL_FILES = Object.freeze(["persona", "models", "skill"]);
export const ENDPOINT_LISTS = Object.freeze(["model", "private"]);
export const FORGES_CONNECTED = Object.freeze(["gitlab", "forgejo", "azure"]);
/** What a try of a secret bundle says. */
export const BUNDLE_STATES = Object.freeze(["ok", "reserved", "resolver-unknown", "resolver-twice", "unreachable", "refused"]);
export const RETIRE_JOBS = Object.freeze(["none", "move"]);
export const MACHINE_LOG_SERVICES = Object.freeze(["worker"]);
export const MACHINE_LIMITS = Object.freeze({
	confirmMs: 120_000, boundNames: 5, deadlineMaxMin: 240, imagePullMs: 45 * 60_000, venueCheckMs: 300_000,
	logLines: 100, logAnswerBytes: 192 * 1024, everyMin: Object.freeze([1, 5, 15, 60]), stepsListed: 16,
	settingMax: 8192, bundleNames: 256, globalTextBytes: 48 * 1024, skillsListed: 100, serversAsked: 4, serversBytes: 24 * 1024,
});
/**
 * What still belongs to a machine and holds its rename and its retirement, in the order a plan lists them. `pinned` are the jobs in
 * line that only this machine may run (`onlyThere`, job-placement.mjs); `automation` the switched-on automations whose `run.worker`
 * it is, which hold a retirement alone, as a rename says them. The last three wait for a person, and what the answer starts goes to
 * this very machine: under another name nobody would take it.
 */
export const MACHINE_BOUND = Object.freeze(["running", "queued", "pinned", "retrying", "preparing", "resident", "automation", "sandbox", "recovery", "subscription", "mcp-sign-in", "approval", "question", "folder-task"]);
/** The steps of a retirement, as its record and its end say them. */
export const RETIRE_STEPS = Object.freeze(["pause", "wait", "jobs", "worker", "proxy", "timer", "queue", "keys"]);
/** Why a retirement was called off: past its deadline, something came to be bound meanwhile, that was not read, its worker ended with a job running, or its journal could not be written. */
/** What a worker that only goes forward waits for before it takes a job under its new name; `machine-doctor.mjs` says each in words. */
export const RENAME_WAITS = Object.freeze(["name-in-use", "name-reserved", "name-shadowed", "setup-lock", "env"]);
export const RETIRE_OFF = Object.freeze(["deadline", "machine-bound", "bound-unread", "job-interrupted", "journal"]);
export const RETIRE_STEP_STATES = Object.freeze(["done", "nothing", "failed"]);
const RUN_STATES = Object.freeze(["applied", "partial", "refused", "unknown"]);

const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const keys = (v, allowed) => object(v) && Object.keys(v).every((k) => allowed.includes(k));
const count = (v, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v >= 0 && v <= max;
const bool = (v) => typeof v === "boolean";
const word = (v) => typeof v === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(v);
const listOf = (v, ok, max) => Array.isArray(v) && v.length <= max && v.every(ok);
/** A machine's name as the worker takes it at boot (config.mjs `workerName`): the charset, and no `.json` or `.log` tail. */
export const machineName = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v) && !/\.(?:json|log)$/i.test(v);
const release = (v) => typeof v === "string" && /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(?:-[0-9A-Za-z.]{1,32})?$/.test(v);
const venue = (v) => typeof v === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(v);
const runtime = (v) => v === "docker" || v === "podman";
const imageName = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._+/:@-]{0,254}$/.test(v);
const jobRow = (j) => keys(j, ["id", "ageSec"]) && typeof j.id === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(j.id) && count(j.ageSec);
/** The name of one bound thing: a job's published id, a resident's, a sandbox's, a connection's. */
const boundName = (v) => typeof v === "string" && /^[A-Za-z0-9._:@/-]{1,128}$/.test(v);
const boundRow = (b) => keys(b, ["what", "count", "names"]) && MACHINE_BOUND.includes(b.what) && count(b.count) && b.count > 0 && listOf(b.names, boundName, MACHINE_LIMITS.boundNames);
const boundRows = (v) => listOf(v, boundRow, MACHINE_BOUND.length) && new Set(v.map((b) => b.what)).size === v.length;

const hex64 = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const bundleId = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);
export const skillName = (v) => typeof v === "string" && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(v);
const envName = (v) => typeof v === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(v);
const userNumber = (v) => typeof v === "string" && /^[1-9][0-9]{0,15}$/.test(v);
/** A forge's address: no user in it, no question and no fragment, so nothing but the forge's own place. */
export const forgeUrl = (v) => {
	if (typeof v !== "string" || v.length > 512 || !/^https?:\/\/[^\s@?#\\]+$/.test(v)) return false;
	try { return new URL(v).hostname !== ""; } catch { return false; }
};
const valkeyUser = (v) => typeof v === "string" && /^machine-[a-z0-9]{8}$/.test(v);
/** What binds a machine's own Valkey password to its request, as a forge's pair is below. */
export const VALKEY_OWN_SEAL_KEY = "valkey/own";
/** What binds a forge's sealed pair to its request, beside the request's id, machine and stamp (`additionalData`, host-seal.mjs). */
export const forgeSealKey = (forge) => `forge/${forge}`;
const sealedOf = (s) => ({ v: s.v, keyId: s.keyId, epk: s.epk, nonce: s.nonce, ct: s.ct });
const fileName = (file, name) => GLOBAL_FILES.includes(file) && (file === "skill" ? skillName(name) : name === undefined || name === null);
export const textDigest = (text) => createHash("sha256").update(text).digest("hex");
function globalWriteOk({ file, name, was, becomes, text }) {
	if (!fileName(file, name) || (was !== null && !hex64(was)) || (becomes !== null && !hex64(becomes)) || was === becomes) return false;
	return text === undefined || (becomes !== null && typeof text === "string" && Buffer.byteLength(text, "utf8") <= MACHINE_LIMITS.globalTextBytes && textDigest(text) === becomes);
}

const serverName = (v) => typeof v === "string" && MCP_SERVER_NAME_RE.test(v);
/** Entries by name, by shape and size alone: what one may hold is the overlay's own rule, judged by the machine (`judgedEntries`). */
const serverSet = (v) => object(v) && Object.keys(v).length <= MACHINE_LIMITS.serversAsked && Object.entries(v).every(([name, entry]) => serverName(name) && object(entry)) && Buffer.byteLength(JSON.stringify(v), "utf8") <= MACHINE_LIMITS.serversBytes;
const serverNames = (v) => listOf(v, serverName, MACHINE_LIMITS.serversAsked) && new Set(v).size === v.length;
/** One endpoint, by shape alone: what an address may be is the two files' own rule, judged by the machine. */
const endpoint = (v) => keys(v, ["host", "port", "slots", "keyless"]) && typeof v.host === "string" && /^[\x21-\x7e]{1,253}$/.test(v.host) && count(v.port, 65535) && v.port > 0 && (v.slots === null || (count(v.slots, 64) && v.slots > 0)) && bool(v.keyless);
const endpointAt = (list, id) => ENDPOINT_LISTS.includes(list) && typeof id === "string" && /^[a-z0-9-]{1,32}$/.test(id);
const serversAsk = ({ set, remove }) => serverSet(set) && serverNames(remove) && Object.keys(set).length + remove.length > 0 && !remove.some((name) => Object.hasOwn(set, name));

/** A confirm's shape, or null. */
export const confirmOf = (v) => (keys(v, ["at", "name"]) && count(v.at) && machineName(v.name) ? { at: v.at, name: v.name } : null);

/** One operation's input, rebuilt from its closed fields, or null. `confirm` is carried where it is there: the phase judges it. */
export function machineInputOf(op, input) {
	const { confirm, ...rest } = object(input) ? input : {};
	if (input !== undefined && !object(input)) return null;
	const said = confirm === undefined ? {} : { confirm: confirmOf(confirm) };
	if (said.confirm === null) return null;
	const of = (allowed, ok, out) => (keys(rest, allowed) && ok ? { ...out, ...said } : null);
	if (op === "rename") return of(["to"], machineName(rest.to), { to: rest.to });
	if (op === "retire") return of(["jobs", "deadlineMin"], RETIRE_JOBS.includes(rest.jobs) && count(rest.deadlineMin, MACHINE_LIMITS.deadlineMaxMin) && rest.deadlineMin >= 1, { jobs: rest.jobs, deadlineMin: rest.deadlineMin });
	if (op === "image-pull") return of(["release"], release(rest.release), { release: rest.release });
	if (op === "service-log") return of(["service"], MACHINE_LOG_SERVICES.includes(rest.service), { service: rest.service });
	if (op === "venue-check") return of(["venue"], venue(rest.venue), { venue: rest.venue });
	if (op === "agent-try") return of(["agent"], TRIAL_AGENT_NAMES.includes(rest.agent), { agent: rest.agent });
	if (op === "metrics-timer") return of(["on", "everyMin"], bool(rest.on) && (rest.on ? MACHINE_LIMITS.everyMin.includes(rest.everyMin) : rest.everyMin === undefined), rest.on ? { on: true, everyMin: rest.everyMin } : { on: false });
	if (op === "bundle-try") return of(["bundle"], bundleId(rest.bundle), { bundle: rest.bundle });
	if (op === "issue-writers") return of(["repos"], listOf(rest.repos, writersRepo, ISSUE_WRITERS_MAX) && rest.repos.length > 0 && new Set(rest.repos).size === rest.repos.length, { repos: rest.repos });
	if (op === "mcp-servers") return of(["set", "remove"], serversAsk(rest), { set: rest.set, remove: rest.remove });
	if (op === "endpoint-set") return of(["list", "id", "endpoint"], endpointAt(rest.list, rest.id) && (rest.endpoint === null || endpoint(rest.endpoint)), { list: rest.list, id: rest.id, endpoint: rest.endpoint === null ? null : { host: rest.endpoint?.host, port: rest.endpoint?.port, slots: rest.endpoint?.slots, keyless: rest.endpoint?.keyless } });
	if (op === "valkey-own") return of(["user", "sealed"], valkeyUser(rest.user) && (rest.sealed === undefined || sealedShape(rest.sealed)), { user: rest.user, ...(rest.sealed === undefined ? {} : { sealed: sealedOf(rest.sealed) }) });
	if (op === "global-write") return of(["file", "name", "was", "becomes", "text"], globalWriteOk(rest), { file: rest.file, ...(rest.file === "skill" ? { name: rest.name } : {}), was: rest.was, becomes: rest.becomes, ...(rest.text === undefined ? {} : { text: rest.text }) });
	if (op === "forge-connect") return of(["forge", "url", "botId", "sealed"], FORGES_CONNECTED.includes(rest.forge) && forgeUrl(rest.url) && (rest.botId === undefined || (rest.forge === "forgejo" && userNumber(rest.botId))) && (rest.sealed === undefined || sealedShape(rest.sealed)), { forge: rest.forge, url: rest.url, ...(rest.botId === undefined ? {} : { botId: rest.botId }), ...(rest.sealed === undefined ? {} : { sealed: sealedOf(rest.sealed) }) });
	return MACHINE_OPERATIONS.includes(op) ? of([], true, {}) : null;
}

const timer = (v) => keys(v, ["on", "everyMin"]) && bool(v.on) && (v.everyMin === null || count(v.everyMin, 1440));
const last = (v, more, ok) => v === null || (keys(v, ["at", "state", "reason", ...more]) && count(v.at) && RUN_STATES.includes(v.state) && (v.reason === null || word(v.reason)) && ok(v));
const logShown = (v) => v === null || (keys(v, ["lines", "size", "cut", "dropped"]) && listOf(v.lines, (l) => typeof l === "string" && !l.includes("\n"), MACHINE_LIMITS.logLines) && Buffer.byteLength(JSON.stringify(v.lines), "utf8") <= MACHINE_LIMITS.logAnswerBytes && (v.size === null || count(v.size)) && bool(v.cut) && count(v.dropped, MACHINE_LIMITS.logLines));

const kept = (v, ok) => v === null || (object(v) && Buffer.byteLength(JSON.stringify(v), "utf8") <= MACHINE_LIMITS.logAnswerBytes && ok(v));
const plainText = (v, max) => typeof v === "string" && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const settingsOf = (v, name) => object(v) && Object.entries(v).every(([key, value]) => name(key) && plainText(value, MACHINE_LIMITS.settingMax));
const settingsShown = (v) => keys(v, ["env", "set", "pending", "unread", "overlay"]) && settingsOf(v.env, envName) && [v.set, v.pending, v.unread].every((list) => listOf(list, envName, 400)) && (v.overlay === null || settingsOf(v.overlay, (key) => /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(key)));
const bundleShown = (v) => keys(v, ["state", "names", "more"]) && BUNDLE_STATES.includes(v.state) && listOf(v.names, envName, MACHINE_LIMITS.bundleNames) && count(v.more);
/** One of the global files as it is: `why` its text is not there, `large`, `secret`, `unsafe`, or `invalid` for
 * providers that do not parse, in which no key can be looked for, or null where it is. */
const globalFile = (v, more = []) => keys(v, ["bytes", "digest", "text", "why", ...more]) && (v.why === null ? typeof v.text === "string" : v.text === null && ["large", "secret", "unsafe", "invalid"].includes(v.why)) && (v.why === "unsafe" ? v.bytes === null && v.digest === null : count(v.bytes) && hex64(v.digest));
const globalShown = (v) => keys(v, ["persona", "models", "skills", "more"]) && [v.persona, v.models].every((f) => f === null || globalFile(f)) && listOf(v.skills, (s) => globalFile(s, ["name"]) && skillName(s.name), MACHINE_LIMITS.skillsListed) && count(v.more);
const sized = (v) => v === null || (keys(v, ["bytes"]) && count(v.bytes));

/** A line of the proxy's rules as a release shipped it: never one an operator wrote. */
const proxyRule = (v) => typeof v === "string" && /^(?:acl|http_access|http_port|include|cache|logformat|access_log|logfile_rotate|external_acl_type) [\x20-\x7e]{1,280}$/.test(v);

/** What a plan of these says it saw: counts, booleans, closed words, names and shipped proxy rules alone, never a path of the machine, a value or an error's text. */
export function machinePlanOk(op, p) {
	const jobs = () => listOf(p.jobs, jobRow, 20) && count(p.jobsMore);
	if (op === "rename") return keys(p, ["to", "bound", "automations", "receiver", "console", "manager"]) && machineName(p.to) && boundRows(p.bound) && count(p.automations) && ["restart", "none", "not-ours"].includes(p.receiver) && bool(p.console) && (p.manager === null || word(p.manager));
	if (op === "retire") return keys(p, ["jobs", "deadlineMin", "bound", "proxies", "timer", "receiver", "console", "manager", "failed"]) && count(p.failed) && RETIRE_JOBS.includes(p.jobs) && count(p.deadlineMin, MACHINE_LIMITS.deadlineMaxMin) && boundRows(p.bound) && listOf(p.proxies, runtime, 2) && bool(p.timer) && bool(p.receiver) && bool(p.console) && (p.manager === null || word(p.manager));
	if (op === "image-pull") return keys(p, ["release", "venues", "present", "setting", "repoint", "running", "last"]) && release(p.release) && listOf(p.venues, runtime, 2) && p.venues.length > 0 && bool(p.present) && keys(p.setting, ["kind", "value"]) && ["official", "default", "custom"].includes(p.setting.kind) && imageName(p.setting.value) && bool(p.repoint) && bool(p.running) && last(p.last, ["release"], (l) => release(l.release));
	if (op === "proxy-reload") return keys(p, ["proxies"]) && listOf(p.proxies, runtime, 2);
	if (op === "proxy-rules") return keys(p, ["proxies", "own", "added", "removed", "fresh", "gone", "yours", "jobs", "jobsMore"]) && [p.fresh, p.gone, p.yours].every((v) => listOf(v, proxyRule, 64)) && listOf(p.proxies, runtime, 2) && [p.own, p.added, p.removed].every((n) => count(n)) && jobs();
	if (op === "service-log") return keys(p, ["service", "source", "shown"]) && MACHINE_LOG_SERVICES.includes(p.service) && ["journal", "file"].includes(p.source) && logShown(p.shown);
	if (op === "venue-check") return keys(p, ["venue", "running", "boundSec", "last"]) && venue(p.venue) && bool(p.running) && count(p.boundSec, 3600) && last(p.last, ["venue"], (l) => venue(l.venue));
	if (op === "agent-try") return keys(p, ["agent", "version", "running", "boundSec", "last"]) && TRIAL_AGENT_NAMES.includes(p.agent) && release(p.version) && bool(p.running) && count(p.boundSec, 3600) && last(p.last, ["agent"], (l) => TRIAL_AGENT_NAMES.includes(l.agent));
	if (op === "metrics-timer") return keys(p, ["before", "after", "manager"]) && timer(p.before) && timer(p.after) && word(p.manager);
	if (op === "settings-read") return keys(p, ["shown"]) && kept(p.shown, settingsShown);
	if (op === "bundle-try") return keys(p, ["bundle", "shown"]) && bundleId(p.bundle) && kept(p.shown, bundleShown);
	if (op === "issue-writers") return keys(p, ["rows"]) && listOf(p.rows, (r) => keys(r, ["repo", "who"]) && writersRepo(r.repo) && ISSUE_WRITERS.includes(r.who), ISSUE_WRITERS_MAX);
	if (op === "updates-look") return keys(p, ["running"]) && bool(p.running);
	if (op === "global-files") return keys(p, ["shown"]) && kept(p.shown, globalShown);
	if (op === "valkey-own") return keys(p, ["user"]) && valkeyUser(p.user);
	if (op === "global-write") return keys(p, ["file", "name", "before", "after"]) && fileName(p.file, p.name) && sized(p.before) && ["written", "gone"].includes(p.after);
	if (op === "mcp-servers") return keys(p, ["added", "changed", "removed", "before", "stays"]) && [p.added, p.changed, p.removed].every(serverNames) && serverSet(p.before) && listOf(p.stays, (h) => plainText(h, 253) && h !== "", 16);
	if (op === "endpoint-set") return keys(p, ["list", "id", "before", "after"]) && endpointAt(p.list, p.id) && [p.before, p.after].every((e) => e === null || endpoint(e)) && !(p.before === null && p.after === null);
	if (op === "forge-connect") return keys(p, ["forge", "keepsHook", "url", "token", "hook", "receiver", "managed", "account"]) && bool(p.keepsHook) && FORGES_CONNECTED.includes(p.forge) && keys(p.url, ["before", "after"]) && (p.url.before === null || plainText(p.url.before, 512)) && forgeUrl(p.url.after) && [p.token, p.hook, p.managed].every(bool) && ["restart", "none", "not-ours"].includes(p.receiver) && (p.account === null || (typeof p.account === "string" && p.account !== "" && plainText(p.account, 128)));
	return false;
}
