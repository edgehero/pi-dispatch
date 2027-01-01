/**
 * The `residents` block of triggers.json (issue #1136, `INT-RESIDENTS-BLOCK`): what a resident is, judged in two steps.
 *
 *   1. AT LOAD, `validateResidents` (pure: no file, no setting, no disk), called by `parseTriggersDocument`, so the
 *      receiver, the poller, the worker, doctor, `pi-dispatch triggers check` and every writer refuse a malformed block
 *      by ONE rule, the whole file with it, as they refuse a malformed trigger. It judges SHAPE only: every field, the
 *      either/or rule between the model side and the writer side, every cross-side pairing, the exchange's symmetry.
 *      The provider keys (`secrets`, `secretsProfile`) and the file secrets (`secretFiles`) are judged right after it,
 *      by the loader's own `run.secrets` code in triggers.mjs (`validateDeclaredKeys`, `validateSecretFiles`), as an
 *      answer rule's keys are (issue #1013): one rule for a declared key wherever a file declares one.
 *   2. BEFORE A START, `residentStartRefusal` (pure, over the deployment facts the caller reads) and
 *      `residentFolderRefusal` (the filesystem, through an injected `fs`): what needs the deployment's allowlist, day
 *      cap, size maxima, projects and private endpoints, and the real paths of the folders. A refusal there is the
 *      resident's `refused` state with a closed reason (`RESIDENT_REFUSAL_REASONS`), never a refused file: the file is
 *      fine, this host cannot serve that entry now.
 *
 * The supervisor builds on what this module returns: the normalized, frozen entries (`normalizeEntry`), their digest
 * (`residentEntryDigest`, a changed digest restarts a resident from the current configuration), and the paths of a
 * resident's folders on the host (`residentPaths`). The name rule and the runtime names are `container-names.mjs`'s
 * (a leaf), re-exported here.
 */

import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join, posix } from "node:path";
import { SCHEDULER_ID_RE } from "./bullmq-internals.mjs";
import { configError } from "./config.mjs";
import { RESIDENT_NAME_RE, residentContainerName, residentNameProblem, residentNetworkName } from "./container-names.mjs";
import { allowlistEntryFor } from "./egress-allowlist.mjs";
import { FORGE_KINDS } from "./forges.mjs";
import { formatCpus, formatMemory, parseCpus, parseMemory } from "./job-size.mjs";
import { imageRefProblem } from "./image-ref.mjs";
import { isBuiltinProviderHost } from "./model-catalog.mjs";
import { MODEL_ENDPOINT_ID_RE } from "./model-endpoints.mjs";
import { modelListProblem, splitModelEntry } from "./model-ref.mjs";
import { parseUsdMicros } from "./money.mjs";
import { privateStoreExposed } from "./private-store-boundary.mjs";
import { PROJECT_ID_RE } from "./project-id.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";
import { deskCommandProblem, isDeskCommand } from "./starter-format.mjs";
import { parseLogins } from "./login-choice.mjs";

export { RESIDENT_NAME_RE, residentContainerName, residentNameProblem, residentNetworkName };

/** Every field an entry may carry. Strict: any other key refuses the file, so a misspelt field never reads as set. */
export const RESIDENT_FIELDS = Object.freeze(["purpose", "image", "command", "folder", "worker", "venue", "memory", "cpus", "egress", "privateEndpoints", "reads", "heartbeat", "restart", "exchange", "models", "secrets", "secretsProfile", "dayHoldUsd", "forge", "secretFiles", "project", "pages", "console", "starter", "messages", "forgeRead", "proposeNotes", "logins"]);
/**
 * `console` (issue #1191): `true` makes the entry the fleet chat, a model-side resident with a console side its worker
 * holds for it (a `fleet-chat` console token, never inside the container). Its command is `/fleet-chat`, built into the
 * job image (`fleetChat`); it lists models and keeps no partner, no page and no file secret; one per triggers file.
 */
export const RESIDENT_CONSOLE_COMMAND = "/fleet-chat";
/**
 * `pages` (issue #1162): the fields of the outlet's limits, each optional, and their ranges, the artifacts store's own
 * (`PI_ARTIFACTS_MAX_FILES` and `PI_ARTIFACTS_MAX_FILE_MB`): the worker keeps the smaller of the entry's and the host's.
 * `questions` (issue #1166): `true` lets the living page ask a person questions, whose answers reach the resident as
 * files in a read-only `/inbox`.
 */
export const RESIDENT_PAGES_FIELDS = Object.freeze(["maxFiles", "maxFileMb", "questions"]);
export const RESIDENT_PAGES_MAX_FILES = 200;
export const RESIDENT_PAGES_MAX_FILE_MB = 1024;
/** The venues a resident runs on. OpenShell's are refused by name (`RESIDENT_REFUSED_VENUES`). */
export const RESIDENT_VENUES = Object.freeze(["local", "podman"]);
/**
 * Refused by name, with the reason: an OpenShell sandbox name holds 19 characters (`sandboxNameOf`), and its copy mode
 * cannot bind `/state`, the one folder that survives a restart.
 */
export const RESIDENT_REFUSED_VENUES = Object.freeze(["openshell", "openshell-bind"]);
/** The longest `purpose`, in characters (code points), as the console shows it. */
export const RESIDENT_PURPOSE_MAX = 200;
/** A resident's size when its entry names none (`INT-RESIDENTS-BLOCK`): a controller's footprint, not a job's 4g and 2. */
export const RESIDENT_MEMORY_DEFAULT = "1g";
export const RESIDENT_CPUS_DEFAULT = "0.5";
/**
 * The caps on `egress` and `privateEndpoints`: with the `resident` marker line, a resident's grant file stays inside the
 * grant helper's 16-line read (`DES-PRIVATE-ENDPOINT-GRANTS`).
 */
export const RESIDENT_EGRESS_MAX = 8;
export const RESIDENT_PRIVATE_ENDPOINTS_MAX = 4;
/**
 * One to six models, on at most two providers (`INT-RESIDENTS-BLOCK`). Six since issue #1163, for a decision pool beside
 * a chat model (five classifiers and one chat model on one provider). An entry listing more than four is a value an
 * earlier loader refuses as broken, so it stamps the file 15 (`TRIGGERS_BLOCK_VALUE_VERSIONS.residents`). The hold's
 * window keys grow with the count, three per listed model's dollar row, and stay inside `RUN_BUDGET_MAX_KEYS`.
 */
export const RESIDENT_MODELS_MAX = 6;
/** The count an earlier loader (issue #1136) takes, and above which an entry needs the triggers file's version 15. */
export const RESIDENT_MODELS_MAX_V14 = 4;
export const RESIDENT_PROVIDERS_MAX = 2;
/** The heartbeat's window, in seconds: 15 to 3600, 120 when the entry names none. */
export const HEARTBEAT_MISSED_MIN_S = 15;
export const HEARTBEAT_MISSED_MAX_S = 3600;
export const HEARTBEAT_MISSED_DEFAULT_S = 120;
/** The crash-loop rule: `maxRestarts` 1 to 20 (5) within `withinMinutes` 1 to 1440 (10). */
export const RESTART_MAX_MIN = 1;
export const RESTART_MAX_MAX = 20;
export const RESTART_MAX_DEFAULT = 5;
export const RESTART_WITHIN_MIN = 1;
export const RESTART_WITHIN_MAX = 1440;
export const RESTART_WITHIN_DEFAULT = 10;
/** The one forge a writer's renewable token may be for: the runner applies it as `GH_TOKEN`/`GITHUB_TOKEN` only. */
export const RESIDENT_FORGE_HOST = "github.com";

/** Issue #1193: a starter's name, as `starter-format.mjs` spells it, and a desk's command. */
export const RESIDENT_STARTER_RE = /^[a-z][a-z0-9-]{1,23}$/;

/**
 * Issue #1266: `messages`, who may message the resident and whom it may message, `{ people?, to?, from? }`, strict.
 * `people: true` lets a person message it from its console page; `to` and `from` each name 1 to
 * `RESIDENT_MESSAGES_PEERS_MAX` other residents of the block. A pair is declared only when BOTH entries name it (`B` in
 * `A.to` exactly when `A` in `B.from`, `checkMessages`), as an exchange is, so neither side alone opens a channel into
 * the other's population. The messages themselves are the worker's (resident-messages.mjs), never a mount the two share.
 */
export const RESIDENT_MESSAGES_FIELDS = Object.freeze(["people", "to", "from"]);
export const RESIDENT_MESSAGES_PEERS_MAX = 8;

/**
 * The closed reasons a resident is `refused` for before a start. This module decides the first group; the supervisor
 * decides `host-budget` (`makeHostBudget`'s `residentFits`), `egress-not-ready` and `egress-off` (the running proxy's
 * residents' rules, and `PI_EGRESS=0`), `image-capability` and `image-missing` (the image preflight's `resident` row, and
 * an image this host does not hold), `venue-unsupported` (a venue this worker does not run), `runtime-unavailable` (a
 * runtime that did not answer), `history-unwritable` (the audit row or the record that must come before a start),
 * `residents-dir-unwritable` (`PI_RESIDENTS_DIR`), `pause-unreadable` and `lease-unreadable` (Valkey, which a start
 * never goes ahead without), and `run-args-refused` (the venue's container argv could not be built for the entry, a
 * Podman resident with no job user to map among them: refused before anything is made, never counted as a restart).
 * Issue #1136, spend: a model-side resident's start also refuses `model-unknown`, `model-unpriced`,
 * `model-fallback-unlisted` and `model-overlay-unreadable` (its models against the catalog and the overlay,
 * resident-models.mjs), the job's secret words when its provider keys cannot be resolved (`secret-profile-unknown`,
 * `secret-profile-ambiguous`, `secret-name-reserved`, `secret-unresolved`, `secret-resolver-unreachable`) and
 * `provider-unconfigured`, and, at its reservation, `dollar-cap` (a dollar window would not take it) and
 * `budget-unreadable` (Valkey did not answer the reserve or the day's ledger), and `dollar-windows-too-many` (issue
 * #1163: the hold would cover more dollar windows than its record carries, `RUN_BUDGET_MAX_KEYS`). A writer's start refuses
 * `forge-profile-unknown` (its `forge.profile` is not in `PI_RENEWABLE_PROFILES`, or its resolver is not an executable
 * file), `forge-resolver-unreachable` (the resolver could not answer: exit 1, a timeout, a spawn fault) and
 * `forge-token-refused` (exit 2, or an answer `judgeRenewableAnswer` refuses: malformed, not an installation token,
 * expired, more than 65 minutes ahead, or pi-dispatch's own), and its file secrets by the job's secret words; and a
 * running writer whose token could not be renewed before it ran out is stopped and shown `refused` with
 * `credential-expired`, never counted as a restart. A later reason is added here, so every reader of a status row (the
 * CLI, the console, doctor) judges one list.
 */
export const RESIDENT_REFUSAL_REASONS = Object.freeze([
	"credentials-not-built",
	"egress-host-not-allowed",
	"egress-provider-host",
	"private-endpoint-unknown",
	"day-hold-above-cap",
	"size-above-max",
	"project-unknown",
	"folder-overlap",
	"folder-unreadable",
	"host-budget",
	"egress-not-ready",
	"egress-off",
	"image-capability",
	"image-missing",
	"venue-unsupported",
	"runtime-unavailable",
	"history-unwritable",
	"residents-dir-unwritable",
	"pause-unreadable",
	"lease-unreadable",
	"run-args-refused",
	"model-unknown",
	"model-unpriced",
	"model-fallback-unlisted",
	// Issue #1191: the fleet chat's console is not on its worker's host (its tokens file and address are the console's).
	"console-not-local",
	"model-overlay-unreadable",
	"secret-profile-unknown",
	"secret-profile-ambiguous",
	"secret-name-reserved",
	"secret-unresolved",
	"secret-resolver-unreachable",
	"provider-unconfigured",
	"dollar-cap",
	"budget-unreadable",
	"dollar-windows-too-many",
	"forge-profile-unknown",
	"forge-resolver-unreachable",
	"forge-token-refused",
	"credential-expired",
	// Issue #1219: a listed model dials a port other than 443 that no declared endpoint covers, or the grant would need
	// more lines than the helper reads.
	"model-endpoint-undeclared",
	"egress-grant-too-long",
	// Issue #1193: a desk's starter has no desk/ folder on this host (not applied here, or undone).
	"starter-missing",
	// Issue #1218: a model side on a ChatGPT or Claude subscription is refused by its subscription's own reasons, the job
	// path's words (a quota or reserve wait is never a refusal: it shows `restarting` until the reset).
	"auth-reauth-required",
	// Issue #1605: a login its host's connections file does not hold.
	"auth-connection-missing",
	"auth-refresh-uncertain",
	"auth-snapshot-too-short",
	"auth-binding-changed",
	"subscription-stale-binding",
	"auth-owner-host",
	"auth-adapter-unavailable",
	"auth-adapter-conflicting",
	"auth-adapter-unapproved",
	"auth-adapter-unsupported",
	"auth-adapter-disabled",
	"auth-store-unavailable",
	"auth-usage-unavailable",
	"subscription-observation-required",
	"auth-policy-invalid",
	// Issue #1397: a Google AI Ultra row's own refusals, which fail the whole connections file and so every resident on it.
	"auth-policy-google-client",
	"auth-policy-unpaid-terms",
	"auth-policy-next-terms",
	"auth-policy-credit",
	"auth-model-unverified",
	"auth-capability-unsupported",
	"auth-endpoint-unsupported",
	// Issue #1252: a model its ChatGPT sign-in does not offer (its Codex catalog), refused before the hold.
	"auth-model-not-offered",
	"auth-venue-unsupported",
	"auth-route-unbounded",
	"auth-mixed-billing",
	"auth-credit-cap-required",
	"subscription-extra-usage",
	// Issue #1266: an entry with `messages`, or (issue #1263) `forgeRead`, on a worker that does not deliver them yet: a
	// loud refusal rather than a resident that runs with a channel its entry promises and nobody carries.
	"messages-not-built",
	"forge-read-not-built",
]);

/**
 * The host and endpoint lines a resident's grant may carry (issue #1219): the helper reads 16 lines, two of them the
 * network and the resident marker (`residentGrantText`).
 */
export const RESIDENT_GRANT_ENTRIES_MAX = 14;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
/** The runner's command class (`parseCommand`, image/runner/src/config.mjs): every C0 control and DEL. */
const COMMAND_CONTROL = /[\u0000-\u001f\u007f]/;
const DIGEST_IMAGE = /@sha256:[0-9a-f]{64}$/;
/** A lower-case DNS host name, no scheme, port or path: the name the proxy matches a CONNECT by. */
const HOST_NAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
/** A secret profile's name, `run.secretsProfile`'s charset (`ID_CHARSET` in triggers.mjs), at most 64 characters. */
const PROFILE_NAME = /^[A-Za-z0-9._-]{1,64}$/;
/** A forge repository as the lifecycle feed names it, `<forge>:<path>`: the path as a line holds it (`REPO_RE` there). */
const REPO_PATH = /^[^\s"\\\x00-\x1f\x7f][^"\\\x00-\x1f\x7f]{0,511}$/;
const PATH_MAX = 4096;
const READS_FIELDS = Object.freeze(["triggers", "repos", "folders"]);

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Whether a host path can be carried by one `-v host:container[:options]` token: absolute, no control byte, and no `:` or
 * `,`, which would move where the container path or the options start. The ONE rule the run builder holds every mount's
 * host path to (`buildResidentRunArgs`) and the loader holds a resident's `folder` and exchange directories to, so an
 * entry the builder would refuse never loads and never reaches a start.
 */
export function mountableHostPath(path) {
	return typeof path === "string" && /^\/[^\x00-\x1f\x7f]*$/.test(path) && !path.includes(":") && !path.includes(",");
}

/** Why `path` is not a folder an entry may name, as a clause, or null: an absolute POSIX path in its normal form, never `/`. */
function folderProblem(path) {
	if (typeof path !== "string" || path === "") return "must be an absolute path";
	if (CONTROL.test(path)) return "must not hold a control character";
	if (path.length > PATH_MAX) return `must be at most ${PATH_MAX} characters`;
	if (!posix.isAbsolute(path)) return "must be an absolute path";
	// The normal form, so the path the file shows is the path that is mounted: `/srv/x/../y` mounts `/srv/y`.
	if (posix.normalize(path) !== path || (path.length > 1 && path.endsWith("/"))) return "must be written in its normal form (no `.` or `..` segment and no doubled or trailing `/`)";
	if (path === "/") return "must not be the root folder";
	return null;
}

/** `folderProblem`, and the mount rule (`mountableHostPath`) for a directory that is mounted into the container. */
function mountedFolderProblem(path) {
	const why = folderProblem(path);
	if (why !== null) return why;
	return mountableHostPath(path) ? null : "must not hold a `:` or a `,`: a mount carries neither in its host path";
}

/**
 * The `residents` block, validated and normalized: a frozen object of name -> frozen entry (`normalizeEntry`), or
 * undefined when the file has no block. THROWS a configError naming the entry and the field (a list member by its
 * index) for anything outside `INT-RESIDENTS-BLOCK`'s load rules. `path` is for messages only. The provider keys
 * and the file secrets are not judged here (see the module comment): call through `parseTriggersDocument`.
 */
export function validateResidents(raw, path) {
	if (raw === undefined) return undefined;
	if (!isPlainObject(raw)) throw configError(`triggers file: residents must be an object mapping resident names to their entries: ${path}`);
	const out = {};
	for (const name of Object.keys(raw)) {
		const problem = residentNameProblem(name);
		// The name is shown as JSON, so a hostile key prints as a quoted string, never as raw bytes.
		if (problem !== null) throw configError(`triggers file: resident name ${JSON.stringify(name)} ${problem}: ${path}`);
		Object.defineProperty(out, name, { value: normalizeEntry(name, raw[name], path), enumerable: true });
	}
	for (const name of Object.keys(out)) checkExchange(name, out, path);
	for (const name of Object.keys(out)) checkMessages(name, out, path);
	// Issue #1191: one fleet chat per deployment, so one entry with the console side per file.
	const chats = Object.keys(out).filter((name) => out[name].console === true);
	if (chats.length > 1) throw configError(`triggers file: residents ${chats.map((n) => JSON.stringify(n)).join(" and ")} both have console: true, and a deployment has one Assistant: ${path}`);
	return Object.freeze(out);
}

/**
 * One entry, judged and normalized. The result carries every field, defaults filled in (`memory`, `cpus`, `heartbeat`,
 * `restart`) and absent ones null, plus `name`, `memMiB` and `cpuCenti` (the size as integers), `dayHoldMicros`, and
 * `side`: `model`, `writer` or `none`. Frozen, all the way down.
 */
function normalizeEntry(name, entry, path) {
	const at = `resident ${JSON.stringify(name)}`;
	const refuse = (message) => configError(`${at}: ${message}: ${path}`);
	if (!isPlainObject(entry)) throw refuse("must be an object");
	for (const key of Object.keys(entry)) {
		if (!RESIDENT_FIELDS.includes(key)) throw refuse(`${JSON.stringify(key)} is not a field (an entry holds ${RESIDENT_FIELDS.join(", ")})`);
	}
	for (const field of ["purpose", "image", "command", "folder", "worker", "venue"]) {
		if (entry[field] === undefined) throw refuse(`${field} is required`);
	}
	const { purpose, image, command, folder, worker, venue } = entry;
	if (typeof purpose !== "string" || purpose.trim() === "") throw refuse("purpose must be a non-empty string");
	if (CONTROL.test(purpose)) throw refuse("purpose must not hold a control character");
	if ([...purpose].length > RESIDENT_PURPOSE_MAX) throw refuse(`purpose must be at most ${RESIDENT_PURPOSE_MAX} characters`);
	const imageProblem = imageRefProblem(image);
	if (imageProblem !== null) throw refuse(`image ${imageProblem.reason}`);
	if (!DIGEST_IMAGE.test(image) || image.indexOf("@") === 0) throw refuse("image must be pinned by its digest, written <ref>@sha256:<64 lower-case hex>");
	if (typeof command !== "string" || !/^\/[^\s/]/.test(command)) throw refuse("command must be the resident's pi extension command written /name or /name args, a slash and then the name");
	if (command !== command.trim()) throw refuse("command must not have leading or trailing whitespace: the arguments reach the command verbatim");
	if (COMMAND_CONTROL.test(command)) throw refuse("command must not hold a control character: a newline would smuggle a second line into what was reviewed as one");
	const folderWhy = mountedFolderProblem(folder);
	if (folderWhy !== null) throw refuse(`folder ${folderWhy}`);
	if (typeof worker !== "string" || !WORKER_NAME_RE.test(worker) || /\.(json|log)$/i.test(worker)) throw refuse("worker must name one worker (1 to 64 letters, digits, dot, underscore or dash, starting with a letter or digit, and no .json or .log suffix)");
	if (RESIDENT_REFUSED_VENUES.includes(venue)) throw refuse(`venue ${JSON.stringify(venue)} is refused for residents: an OpenShell sandbox name holds 19 characters and its copy mode cannot bind /state, the folder a resident keeps`);
	if (!RESIDENT_VENUES.includes(venue)) throw refuse("venue must be local or podman: a resident names its venue and never falls back to the worker's default");

	let memMiB, cpuCenti;
	try {
		memMiB = parseMemory(entry.memory ?? RESIDENT_MEMORY_DEFAULT);
	} catch (error) {
		throw refuse(`memory: ${error.message}`);
	}
	try {
		cpuCenti = parseCpus(entry.cpus ?? RESIDENT_CPUS_DEFAULT);
	} catch (error) {
		throw refuse(`cpus: ${error.message}`);
	}

	const egress = hostList(entry.egress, refuse);
	const privateEndpoints = endpointList(entry.privateEndpoints, refuse);
	const reads = readsOf(entry.reads, refuse);
	const heartbeat = heartbeatOf(entry.heartbeat, refuse);
	const restart = restartOf(entry.restart, refuse);
	const exchange = exchangeOf(entry.exchange, refuse);

	const models = entry.models === undefined ? null : modelsOf(entry.models, refuse);
	if (entry.secrets !== undefined && !isPlainObject(entry.secrets)) throw refuse("secrets must be an object mapping provider key variable names to references");
	if (entry.secretsProfile !== undefined && typeof entry.secretsProfile !== "string") throw refuse("secretsProfile must be a string naming one of the resolver profiles this deployment declares");
	let dayHoldMicros = null;
	if (entry.dayHoldUsd !== undefined) {
		try {
			dayHoldMicros = parseUsdMicros(entry.dayHoldUsd, "dayHoldUsd");
		} catch (error) {
			throw refuse(error.message);
		}
	}
	const forge = entry.forge === undefined ? null : forgeOf(entry.forge, refuse);
	if (entry.secretFiles !== undefined && !isPlainObject(entry.secretFiles)) throw refuse("secretFiles must be an object mapping file names to references");
	if (entry.project !== undefined && (typeof entry.project !== "string" || !PROJECT_ID_RE.test(entry.project))) throw refuse("project must be a project id (1 to 32 of a-z, 0-9 and -, starting with a letter or digit)");
	const pages = entry.pages === undefined ? null : pagesOf(entry.pages, refuse);
	if (entry.console !== undefined && entry.console !== true) throw refuse("console must be true, or left out");
	const consoleSide = entry.console === true;
	// Issue #1193: a starter's desk. `starter` names the applied starter whose desk/ folder the worker mounts read-only at
	// /starter, and only a desk's command reads it, so each needs the other.
	if (entry.starter !== undefined && (typeof entry.starter !== "string" || !RESIDENT_STARTER_RE.test(entry.starter))) throw refuse("starter must name an applied starter (2 to 24 of a-z, 0-9 and -, starting with a letter)");
	const starter = entry.starter ?? null;
	// A desk's command is judged by the one rule the starter format and the runner hold it to (`deskCommandProblem`), so
	// an entry that loads is one whose container runs: `/desk x every=5` would exit `command-error` at every start.
	const desk = isDeskCommand(command);
	if (desk) {
		const problem = deskCommandProblem(command);
		if (problem !== null) throw refuse(problem);
	}
	if (starter !== null && !desk) throw refuse("starter is read by a desk, whose command is /desk <skill>: a starter's desk/ folder means nothing to another command");
	if (desk && starter === null) throw refuse("a /desk command reads its skill from a starter's desk/ folder: name the starter");
	if (desk && models === null) throw refuse("a desk answers with a model: list its models and their dayHoldUsd");

	// The sides (`CONST-TOKEN-SCOPED-PER-JOB`): one kind of credential, or none, never both. Judged on the declarations.
	const keys = entry.secrets !== undefined || entry.secretsProfile !== undefined;
	if (models !== null && forge !== null) throw refuse("models and forge cannot be combined: a resident holds a model key or a forge write credential, never both");
	if (models !== null && entry.secretFiles !== undefined) throw refuse("models and secretFiles cannot be combined: file secrets are the writer side's, and a model-side resident holds its provider keys only");
	if (forge !== null && keys) throw refuse("forge cannot be combined with secrets or secretsProfile: a writer holds its forge token and no provider key");
	if (keys && models === null) throw refuse("secrets and secretsProfile declare the keys of a resident's models, and this entry lists no models");
	if (entry.secretFiles !== undefined && forge === null) throw refuse("secretFiles belongs to the writer side, and this entry declares no forge");
	if (dayHoldMicros !== null && models === null) throw refuse("dayHoldUsd is the day hold of a resident's models, and this entry lists no models");
	if (models !== null && dayHoldMicros === null) throw refuse("dayHoldUsd is required with models: a model-side resident spends against its own day hold");
	// Issue #1191: the fleet chat. Its console token is its worker's, so the either/or rule above still holds for what is in
	// the container: a model key, and nothing of the forge. What it may not carry is what it has no use for.
	if (consoleSide) {
		if (models === null) throw refuse("console makes the entry the Assistant, which answers with a model: list its models and their dayHoldUsd");
		if (command !== RESIDENT_CONSOLE_COMMAND) throw refuse(`console makes the entry the Assistant, whose command is ${RESIDENT_CONSOLE_COMMAND}, built into the job image`);
		if (exchange !== null) throw refuse("console cannot be combined with exchange: the Assistant keeps no partner");
		if (pages !== null) throw refuse("console cannot be combined with pages: the Assistant answers in the console's own chat, not on a page");
	}
	if (forge !== null) {
		const at = egress.findIndex(isBuiltinProviderHost);
		if (at >= 0) throw refuse(`egress[${at}] names a host where a builtin provider's models are served, and a writer holds no model key: a writer that reaches a provider would hold both halves the either/or rule keeps apart`);
	}
	// Issue #1266: who may message it. A message reaches a resident only as a file its worker writes under `/inbox`, and
	// it answers through a file in `/pages`, so the entry needs `pages`, the field both mounts come with. The fleet chat
	// answers people in the console's own chat, never on a resident's thread.
	const messages = messagesOf(entry.messages, name, refuse);
	if (messages !== null && consoleSide) throw refuse("console cannot be combined with messages: the Assistant answers people in the console's own chat");
	if (messages !== null && pages === null) throw refuse("messages needs pages: a message reaches a resident as a file under its /inbox, and it answers through /pages, both mounted only for an entry with pages");
	// Issue #1263: a desk asks its worker for an item's text. The read is the worker's, with its own forge credential, so
	// the entry names no token; what it may read is what its feed reads (`reads.repos`), and the text lands in /inbox.
	if (entry.forgeRead !== undefined && typeof entry.forgeRead !== "boolean") throw refuse("forgeRead must be true, or left out");
	const forgeRead = entry.forgeRead === true;
	if (forgeRead) {
		if (consoleSide) throw refuse("console cannot be combined with forgeRead: the Assistant reads the console, not a forge");
		if (forge !== null) throw refuse("forge cannot be combined with forgeRead: a writer reads its forge with its own token, and the worker's read is for a resident that holds none");
		if (pages === null) throw refuse("forgeRead needs pages: an item's text reaches a resident as a file under its /inbox, mounted only for an entry with pages");
		if (reads.repos.length === 0) throw refuse("forgeRead reads items of the repositories reads.repos names, and this entry names none");
	}
	// Issue #1317: it may propose notes about its project, for a person to adopt. It writes them into its /pages and reads what
	// became of them in its /inbox; whose notes they are is its project's operator's to decide, so it needs both.
	if (entry.proposeNotes !== undefined && typeof entry.proposeNotes !== "boolean") throw refuse("proposeNotes must be true, or left out");
	const proposeNotes = entry.proposeNotes === true;
	if (proposeNotes) {
		if (consoleSide) throw refuse("console cannot be combined with proposeNotes: a person who chats with it writes an answer on the project's own page");
		if (entry.project === undefined) throw refuse("proposeNotes needs project: a note is about a project, and its operator decides on it");
		if (pages === null) throw refuse("proposeNotes needs pages: a resident writes its notes into /pages, mounted only for an entry with pages");
	}

	// Issue #1605: the logins its models run on, before its project's and the host's default. Only a resident that calls models has any.
	const logins = entry.logins === undefined ? undefined : parseLogins(entry.logins, `${at}: logins`, path);
	if (logins !== undefined && models === null) throw refuse("logins needs models: a resident that calls no model uses no login");

	return Object.freeze({
		name,
		purpose,
		image,
		command,
		folder,
		worker,
		venue,
		memory: formatMemory(memMiB),
		cpus: formatCpus(cpuCenti),
		memMiB,
		cpuCenti,
		egress,
		privateEndpoints,
		reads,
		heartbeat,
		restart,
		exchange,
		models,
		secrets: entry.secrets === undefined ? null : Object.freeze({ ...entry.secrets }),
		secretsProfile: entry.secretsProfile ?? null,
		dayHoldUsd: entry.dayHoldUsd ?? null,
		dayHoldMicros,
		forge,
		secretFiles: entry.secretFiles === undefined ? null : Object.freeze({ ...entry.secretFiles }),
		project: entry.project ?? null,
		side: models !== null ? "model" : forge !== null ? "writer" : "none",
		// Issue #1162: present only when the entry sets it, so an entry without `pages` keeps the digest it had and no
		// resident restarts at the upgrade (`residentEntryDigest` leaves an absent member out, never a null one).
		...(pages !== null ? { pages } : {}),
		// Issue #1191: likewise present only on the fleet chat's entry, so no other entry's digest moves.
		...(consoleSide ? { console: true } : {}),
		// Issue #1193: likewise only on a starter's desk.
		...(starter !== null ? { starter } : {}),
		// Issue #1266 and #1263: likewise only where set, so no entry without them restarts at the upgrade, and neither
		// does one that writes `people: false` or `forgeRead: false`, which say what absent says.
		...(messages !== null ? { messages } : {}),
		...(forgeRead ? { forgeRead: true } : {}),
		...(proposeNotes ? { proposeNotes: true } : {}),
		// Issue #1605: likewise only where it chooses one.
		...(logins !== undefined ? { logins } : {}),
	});
}

/**
 * `messages` (issue #1266): `{ people?, to?, from? }`, strict, naming at least one of them. Normalized with only what it
 * grants: `people: true` (a `false` is dropped, as absent), and `to` and `from` where listed. Null where it grants
 * nothing, so `{ "people": false }` is the entry without `messages` and its digest does not move. Each list holds 1 to
 * `RESIDENT_MESSAGES_PEERS_MAX` distinct resident names, never the entry's own; whether each names an entry of the block
 * that names this one back is `checkMessages`'s, once every entry is judged.
 */
function messagesOf(value, name, refuse) {
	if (value === undefined) return null;
	if (!isPlainObject(value)) throw refuse("messages must be { people?, to?, from? }");
	for (const key of Object.keys(value)) if (!RESIDENT_MESSAGES_FIELDS.includes(key)) throw refuse(`messages.${key} is not a field (messages holds people, to and from)`);
	if (Object.keys(value).length === 0) throw refuse("messages names nothing; leave it out for none");
	if (value.people !== undefined && typeof value.people !== "boolean") throw refuse("messages.people must be true or false");
	const peers = (field) => (value[field] === undefined ? null : listOf(value[field], `messages.${field}`, refuse, { max: RESIDENT_MESSAGES_PEERS_MAX, what: "resident names", check: (peer) => (residentNameProblem(peer) !== null ? "must name another resident of this block" : peer === name ? "names this resident itself" : null) }));
	const to = peers("to");
	const from = peers("from");
	const out = { ...(value.people === true ? { people: true } : {}), ...(to !== null ? { to } : {}), ...(from !== null ? { from } : {}) };
	return Object.keys(out).length === 0 ? null : Object.freeze(out);
}

/**
 * `pages` (issue #1162): `{ maxFiles?, maxFileMb?, questions? }`, strict, each limit a whole number in the store's own
 * range, `{}` for the host's limits. Normalized with both limits, null where the entry leaves one to the host, and
 * `questions: true` only where the entry asks questions (issue #1166): left out otherwise, `false` included, so an entry
 * that does not ask keeps the digest it had and its resident does not restart.
 */
function pagesOf(value, refuse) {
	if (!isPlainObject(value)) throw refuse("pages must be { maxFiles?, maxFileMb?, questions? }, or {} for this host's artifacts limits");
	for (const key of Object.keys(value)) if (!RESIDENT_PAGES_FIELDS.includes(key)) throw refuse(`pages.${key} is not a field (pages holds ${RESIDENT_PAGES_FIELDS.slice(0, -1).join(", ")} and ${RESIDENT_PAGES_FIELDS.at(-1)})`);
	const bounded = (field, max) => {
		const n = value[field];
		if (n === undefined) return null;
		if (!Number.isSafeInteger(n) || n < 1 || n > max) throw refuse(`pages.${field} must be a whole number from 1 to ${max}`);
		return n;
	};
	if (value.questions !== undefined && typeof value.questions !== "boolean") throw refuse("pages.questions must be true or false");
	return Object.freeze({ maxFiles: bounded("maxFiles", RESIDENT_PAGES_MAX_FILES), maxFileMb: bounded("maxFileMb", RESIDENT_PAGES_MAX_FILE_MB), ...(value.questions === true ? { questions: true } : {}) });
}

/** A non-empty list of distinct values, each held to `check` (a clause on failure, else null), or [] when absent. */
function listOf(value, field, refuse, { max = Infinity, check, what }) {
	if (value === undefined) return Object.freeze([]);
	if (!Array.isArray(value) || value.length === 0) throw refuse(`${field} must be a non-empty array of ${what} when present; leave it out for none`);
	if (value.length > max) throw refuse(`${field} names ${value.length}, more than ${max}`);
	const seen = new Set();
	value.forEach((item, i) => {
		const why = check(item);
		if (why !== null) throw refuse(`${field}[${i}] ${why}`);
		if (seen.has(item)) throw refuse(`${field}[${i}] repeats an earlier entry`);
		seen.add(item);
	});
	return Object.freeze([...value]);
}

function hostList(value, refuse) {
	return listOf(value, "egress", refuse, { max: RESIDENT_EGRESS_MAX, what: "host names", check: (h) => (typeof h === "string" && HOST_NAME.test(h) ? null : "must be a lower-case host name, with no scheme, port or path") });
}

function endpointList(value, refuse) {
	return listOf(value, "privateEndpoints", refuse, { max: RESIDENT_PRIVATE_ENDPOINTS_MAX, what: "endpoint ids", check: (id) => (typeof id === "string" && MODEL_ENDPOINT_ID_RE.test(id) ? null : "must be the id of an endpoint in private-endpoints.json: 1 to 32 of a-z, 0-9 and -") });
}

/** `reads`: what the resident's copy of the lifecycle feed holds. Absent, the copy is empty. */
function readsOf(value, refuse) {
	if (value === undefined) return Object.freeze({ triggers: Object.freeze([]), repos: Object.freeze([]), folders: Object.freeze([]) });
	if (!isPlainObject(value)) throw refuse("reads must be an object of triggers, repos and folders");
	for (const key of Object.keys(value)) if (!READS_FIELDS.includes(key)) throw refuse(`reads.${key} is not a field (reads holds ${READS_FIELDS.join(", ")})`);
	if (Object.keys(value).length === 0) throw refuse("reads names nothing; leave it out for an empty feed");
	return Object.freeze({
		triggers: listOf(value.triggers, "reads.triggers", refuse, { what: "trigger ids", check: (id) => (typeof id === "string" && SCHEDULER_ID_RE.test(id) ? null : "must be a trigger id (1 to 200 letters, digits, dot, underscore or dash)") }),
		repos: listOf(value.repos, "reads.repos", refuse, {
			what: "forge-qualified repositories",
			check: (repo) => {
				const colon = typeof repo === "string" ? repo.indexOf(":") : -1;
				return colon > 0 && FORGE_KINDS.includes(repo.slice(0, colon)) && REPO_PATH.test(repo.slice(colon + 1)) && repo.slice(colon + 1).includes("/") ? null : `must be a forge-qualified repository, <forge>:<owner>/<name> with the forge one of ${FORGE_KINDS.join(", ")}`;
			},
		}),
		folders: listOf(value.folders, "reads.folders", refuse, { what: "absolute paths", check: (folder) => folderProblem(folder) }),
	});
}

function heartbeatOf(value, refuse) {
	if (value === undefined) return Object.freeze({ missedAfterSeconds: HEARTBEAT_MISSED_DEFAULT_S });
	if (value === false) return false;
	if (!isPlainObject(value)) throw refuse("heartbeat must be { missedAfterSeconds } or false for none");
	for (const key of Object.keys(value)) if (key !== "missedAfterSeconds") throw refuse(`heartbeat.${key} is not a field (heartbeat holds missedAfterSeconds)`);
	const seconds = value.missedAfterSeconds ?? HEARTBEAT_MISSED_DEFAULT_S;
	if (!Number.isSafeInteger(seconds) || seconds < HEARTBEAT_MISSED_MIN_S || seconds > HEARTBEAT_MISSED_MAX_S) throw refuse(`heartbeat.missedAfterSeconds must be a whole number of seconds from ${HEARTBEAT_MISSED_MIN_S} to ${HEARTBEAT_MISSED_MAX_S}`);
	return Object.freeze({ missedAfterSeconds: seconds });
}

function restartOf(value, refuse) {
	if (value === undefined) return Object.freeze({ maxRestarts: RESTART_MAX_DEFAULT, withinMinutes: RESTART_WITHIN_DEFAULT });
	if (!isPlainObject(value)) throw refuse("restart must be { maxRestarts, withinMinutes }");
	for (const key of Object.keys(value)) if (key !== "maxRestarts" && key !== "withinMinutes") throw refuse(`restart.${key} is not a field (restart holds maxRestarts and withinMinutes)`);
	const maxRestarts = value.maxRestarts ?? RESTART_MAX_DEFAULT;
	const withinMinutes = value.withinMinutes ?? RESTART_WITHIN_DEFAULT;
	if (!Number.isSafeInteger(maxRestarts) || maxRestarts < RESTART_MAX_MIN || maxRestarts > RESTART_MAX_MAX) throw refuse(`restart.maxRestarts must be a whole number from ${RESTART_MAX_MIN} to ${RESTART_MAX_MAX}`);
	if (!Number.isSafeInteger(withinMinutes) || withinMinutes < RESTART_WITHIN_MIN || withinMinutes > RESTART_WITHIN_MAX) throw refuse(`restart.withinMinutes must be a whole number of minutes from ${RESTART_WITHIN_MIN} to ${RESTART_WITHIN_MAX}`);
	return Object.freeze({ maxRestarts, withinMinutes });
}

/** `exchange`, alone: its partner is judged once every entry is (`checkExchange`). */
function exchangeOf(value, refuse) {
	if (value === undefined) return null;
	if (!isPlainObject(value)) throw refuse("exchange must be { with, out, in }");
	for (const key of Object.keys(value)) if (!["with", "out", "in"].includes(key)) throw refuse(`exchange.${key} is not a field (exchange holds with, out and in)`);
	if (residentNameProblem(value.with) !== null) throw refuse("exchange.with must name another resident of this block");
	if (value.out === undefined && value.in === undefined) throw refuse("exchange shares nothing: it names neither out nor in");
	for (const side of ["out", "in"]) {
		if (value[side] === undefined) continue;
		const why = mountedFolderProblem(value[side]);
		if (why !== null) throw refuse(`exchange.${side} ${why}`);
	}
	if (value.out !== undefined && value.out === value.in) throw refuse("exchange.out and exchange.in name the same directory: a resident writes one and reads its partner's other");
	return Object.freeze({ with: value.with, out: value.out ?? null, in: value.in ?? null });
}

function modelsOf(value, refuse) {
	const problem = modelListProblem(value);
	if (problem !== null) throw refuse(`models ${problem}`);
	if (value.length > RESIDENT_MODELS_MAX) throw refuse(`models names ${value.length}, more than ${RESIDENT_MODELS_MAX}`);
	const providers = new Set(value.map((ref) => splitModelEntry(ref).provider));
	if (providers.size > RESIDENT_PROVIDERS_MAX) throw refuse(`models are on ${providers.size} providers, more than ${RESIDENT_PROVIDERS_MAX}`);
	return Object.freeze([...value]);
}

function forgeOf(value, refuse) {
	if (!isPlainObject(value)) throw refuse("forge must be { profile, host }");
	for (const key of Object.keys(value)) if (key !== "profile" && key !== "host") throw refuse(`forge.${key} is not a field (forge holds profile and host)`);
	if (typeof value.profile !== "string" || !PROFILE_NAME.test(value.profile)) throw refuse("forge.profile must name a renewable secret profile: 1 to 64 letters, digits, dot, dash and underscore");
	if (value.host !== RESIDENT_FORGE_HOST) throw refuse(`forge.host must be ${RESIDENT_FORGE_HOST}: the runner renews a writer's token as GH_TOKEN and GITHUB_TOKEN only`);
	return Object.freeze({ profile: value.profile, host: value.host });
}

/** The exchange's partner: named, another entry, on the same worker, naming this one back with `out` and `in` swapped. */
function checkExchange(name, residents, path) {
	const exchange = residents[name].exchange;
	if (exchange === null) return;
	const refuse = (message) => configError(`resident ${JSON.stringify(name)}: ${message}: ${path}`);
	if (exchange.with === name) throw refuse("exchange.with names this resident itself");
	const partner = Object.hasOwn(residents, exchange.with) ? residents[exchange.with] : null;
	if (partner === null) throw refuse(`exchange.with names ${JSON.stringify(exchange.with)}, which no entry of the block is`);
	if (partner.worker !== residents[name].worker) throw refuse(`exchange.with names ${JSON.stringify(exchange.with)}, which runs on another worker: an exchange joins two residents of one host`);
	const back = partner.exchange;
	if (back === null || back.with !== name || back.out !== exchange.in || back.in !== exchange.out) throw refuse(`exchange is not symmetric: ${JSON.stringify(exchange.with)} must name this resident back, with out and in swapped`);
}

/**
 * The message pairs (issue #1266): every name in `to` and `from` is an entry of the block, and each pair is declared by
 * both sides, `B` in this entry's `to` exactly when this entry is in `B`'s `from` (and `from` likewise), the refusal
 * naming the one-sided pair. Over the whole block, not one worker's residents as an exchange is: a message goes through
 * the workers and Valkey, never a folder two containers share, so the partner may run on another host.
 */
function checkMessages(name, residents, path) {
	const mine = residents[name].messages;
	if (!mine) return;
	const refuse = (message) => configError(`resident ${JSON.stringify(name)}: ${message}: ${path}`);
	for (const [field, back] of [["to", "from"], ["from", "to"]]) {
		for (const peer of mine[field] ?? []) {
			if (!Object.hasOwn(residents, peer)) throw refuse(`messages.${field} names ${JSON.stringify(peer)}, which no entry of the block is`);
			if (!(residents[peer].messages?.[back] ?? []).includes(name)) throw refuse(`messages.${field} names ${JSON.stringify(peer)}, whose messages.${back} does not name ${JSON.stringify(name)}: a message pair is declared by both entries, ${field === "to" ? `${JSON.stringify(name)} to ${JSON.stringify(peer)}` : `${JSON.stringify(peer)} to ${JSON.stringify(name)}`}`);
		}
	}
}

/**
 * Whether a top-level key is a near miss of `residents` (`INT-TRIGGERS-FILE-CONTRACT`): every case and separator variant
 * of `resident`, `residents`, `residentService` and `residentServices`, and a key outside plain ASCII whose letters are
 * one of those in order, which can be drawn exactly like it (the `secretBundles` rule). The caller skips the exact
 * spelling. A misspelt block the loader ignored would run nothing while the file reads as declaring a resident.
 */
export function isResidentsNearMiss(key) {
	const text = String(key);
	const normalized = text.replace(/[^a-z0-9]/gi, "").toLowerCase();
	const targets = ["resident", "residents", "residentservice", "residentservices"];
	if (/^[\x20-\x7E]*$/.test(text)) return targets.includes(normalized);
	const isSubsequence = (needle, hay) => {
		let i = 0;
		for (const ch of hay) if (i < needle.length && needle[i] === ch) i++;
		return i === needle.length;
	};
	return normalized.length >= 6 && targets.some((t) => isSubsequence(normalized, t));
}

/**
 * The triggers file version a RAW `residents` block needs beyond its row's 14 (`TRIGGERS_BLOCK_VALUE_VERSIONS.residents`
 * in triggers.mjs): 15 when any entry lists more than four models (issue #1163) or holds `pages` (issue #1162), which a
 * loader of issue #1136 refuses as broken, 16 for `console`, 17 for `starter`, 18 for `messages` or `forgeRead`, and 24 for `proposeNotes` or `logins`, else 1. Read off the value as written, before it is judged, so a malformed block answers 1 and is refused
 * by the loader for what it is.
 */
export function residentsBlockVersion(block) {
	if (!isPlainObject(block)) return 1;
	const entries = Object.values(block).filter(isPlainObject);
	// Issue #1162: an entry with `pages`, a field a loader of issue #1136 refuses by name, needs 15 for the same reason.
	// Issue #1191: an entry with `console`, a field a loader of 15 refuses by name, needs 16.
	// Issue #1193: an entry with `starter`, a field a loader of 16 refuses by name, needs 17.
	// Issue #1317: an entry with `proposeNotes`, a field every loader before 24 refuses by name, whatever it holds.
	// Issue #1605: an entry with `logins`, the same.
	if (entries.some((entry) => Object.hasOwn(entry, "proposeNotes") || Object.hasOwn(entry, "logins"))) return 24;
	// Issue #1266 and #1263: an entry with `messages` or `forgeRead`, fields a loader of 17 refuses by name, needs 18,
	// even one written `false`: that loader refuses the key, whatever it holds.
	if (entries.some((entry) => Object.hasOwn(entry, "messages") || Object.hasOwn(entry, "forgeRead"))) return 18;
	if (entries.some((entry) => Object.hasOwn(entry, "starter"))) return 17;
	if (entries.some((entry) => Object.hasOwn(entry, "console"))) return 16;
	return entries.some((entry) => (Array.isArray(entry.models) && entry.models.length > RESIDENT_MODELS_MAX_V14) || Object.hasOwn(entry, "pages")) ? 15 : 1;
}

/** JSON with every object's keys sorted, `undefined` members left out: the same text for the same value in any order. */
function canonicalJson(value) {
	if (Array.isArray(value)) return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
	if (isPlainObject(value)) {
		const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
		return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
	}
	return JSON.stringify(value) ?? "null";
}

/**
 * The digest of one entry (64 hex), stable over key order: the supervisor restarts a resident whose digest changed,
 * from the current configuration, so a narrowed entry is narrow from its next container. Pass the normalized entry
 * `validateResidents` returns, so a default written out (`"memory": "1g"`) and one left out are the same entry.
 */
export function residentEntryDigest(entry) {
	return createHash("sha256").update(canonicalJson(entry)).digest("hex");
}

/**
 * Why an entry cannot start on this host now, over the deployment facts the caller reads (PURE): null, or
 * `{ reason, field }`, `reason` one of `RESIDENT_REFUSAL_REASONS` and `field` the entry's field at fault. Never a value.
 *
 *   credentialsBuilt  whether this build runs a resident's credentials and spend; false until they ship, so an entry
 *                     declaring any of them is refused `credentials-not-built` first
 *   modelSideBuilt    whether this build runs the model side (provider keys and the day hold, issue #1136): then a
 *                     model-side entry's `models`, `secrets`, `secretsProfile` and `dayHoldUsd` pass that first refusal,
 *                     while a writer's `forge` and `secretFiles` are still refused until `credentialsBuilt`
 *   allowlist         the deployment's egress allowlist entries (`parseAllowlist`), each listed host must be admitted by
 *                     one (`allowlistEntryFor`, the proxy's own `dstdomain` reading)
 *   providerHosts     the hosts the operator's overlay `models.json` names for a provider (a writer may name none)
 *   privateEndpoints  the endpoint ids `private-endpoints.json` declares
 *   dayCapMicros      the deployment's day cap (`PI_DAILY_COST_USD`), or null for none
 *   maxMemMiB, maxCpuCenti  `PI_RESIDENT_MAX_MEMORY` and `PI_RESIDENT_MAX_CPUS`, as integers
 *   projects          the project ids the projects file lists, or null when there is none
 *   starterDesk       `(name) => boolean`, whether that starter's desk/ folder is a folder on this host (issue #1193)
 *   messagesBuilt     whether this build delivers a resident's messages (issue #1266): false by default, so a caller
 *                     that does not say so refuses an entry with `messages` (`messages-not-built`); start.mjs says true
 *                     since the delivery and the outbox landed (resident-message-flow.mjs)
 *   forgeReadBuilt    likewise for an item's text a desk asks its worker for (issue #1263): `forge-read-not-built`;
 *                     start.mjs says true since the item read landed (resident-forge-read.mjs)
 */
export function residentStartRefusal(entry, { credentialsBuilt = false, modelSideBuilt = false, messagesBuilt = false, forgeReadBuilt = false, allowlist = [], providerHosts = [], privateEndpoints = [], modelDials = [], dayCapMicros = null, maxMemMiB, maxCpuCenti, projects = null, starterDesk = null } = {}) {
	if (!credentialsBuilt) {
		const fields = modelSideBuilt === true ? ["forge", "secretFiles"] : ["models", "secrets", "secretsProfile", "dayHoldUsd", "forge", "secretFiles"];
		const declared = fields.find((field) => entry[field] !== null && entry[field] !== undefined);
		if (declared !== undefined) return { reason: "credentials-not-built", field: declared };
	}
	// Issue #1266 and #1263, the `credentialsBuilt` precedent: the entry loads, and a worker that carries no messages or
	// item reads yet refuses it loudly at each start, never a resident that runs while nobody delivers what it waits for.
	if (!messagesBuilt && entry.messages) return { reason: "messages-not-built", field: "messages" };
	if (!forgeReadBuilt && entry.forgeRead === true) return { reason: "forge-read-not-built", field: "forgeRead" };
	if (entry.egress.some((host) => allowlistEntryFor(allowlist, host) === null)) return { reason: "egress-host-not-allowed", field: "egress" };
	if (entry.side === "writer" && entry.egress.some((host) => providerHosts.map((h) => String(h).toLowerCase()).includes(host))) return { reason: "egress-provider-host", field: "egress" };
	if (entry.privateEndpoints.some((id) => !privateEndpoints.includes(id))) return { reason: "private-endpoint-unknown", field: "privateEndpoints" };
	// Issue #1219: a listed model whose overlay baseUrl dials a port other than 443 reaches the proxy only through a model
	// endpoint (model-endpoints.json) or a private endpoint the entry names, either at that host and port. Anything else
	// would start and then be refused on its first call.
	if ((modelDials ?? []).some((d) => d.port !== 443 && d.modelEndpoint === null && d.privateEndpoint === null)) return { reason: "model-endpoint-undeclared", field: "models" };
	const modelIds = new Set((modelDials ?? []).map((d) => d.modelEndpoint).filter((id) => typeof id === "string"));
	if (entry.egress.length + entry.privateEndpoints.length + modelIds.size > RESIDENT_GRANT_ENTRIES_MAX) return { reason: "egress-grant-too-long", field: "models" };
	if (entry.dayHoldMicros !== null && Number.isSafeInteger(dayCapMicros) && entry.dayHoldMicros > dayCapMicros) return { reason: "day-hold-above-cap", field: "dayHoldUsd" };
	if (Number.isSafeInteger(maxMemMiB) && entry.memMiB > maxMemMiB) return { reason: "size-above-max", field: "memory" };
	if (Number.isSafeInteger(maxCpuCenti) && entry.cpuCenti > maxCpuCenti) return { reason: "size-above-max", field: "cpus" };
	if (entry.project !== null && !(Array.isArray(projects) && projects.includes(entry.project))) return { reason: "project-unknown", field: "project" };
	if (typeof entry.starter === "string" && !(typeof starterDesk === "function" && starterDesk(entry.starter) === true)) return { reason: "starter-missing", field: "starter" };
	return null;
}

/** Every directory a resident names on the host: its folder, then its exchange directories, each with its field. */
function ownDirectories(entry) {
	const dirs = [{ field: "folder", path: entry.folder }];
	if (entry.exchange?.out) dirs.push({ field: "exchange.out", path: entry.exchange.out });
	if (entry.exchange?.in) dirs.push({ field: "exchange.in", path: entry.exchange.in });
	return dirs;
}

/** Every folder and exchange directory of every entry: what a job's folder may not overlap (`resident-folder`). */
export function residentDirectories(residents) {
	const out = new Set();
	for (const entry of Object.values(residents ?? {})) for (const { path } of ownDirectories(entry)) out.add(path);
	return [...out];
}

/**
 * Whether two directories overlap: one is, contains or lies inside the other, on real paths and their descendants, and
 * by directory identity, which also catches a case alias or a firmlink (`privateStoreExposed`, both ways). Throws the
 * boundary's own error when a path cannot be read for a reason other than its absence.
 */
export function directoriesOverlap(a, b, { fs = nodeFs } = {}) {
	return privateStoreExposed(a, b, { fs }) || privateStoreExposed(b, a, { fs });
}

/**
 * Why `name`'s folder or exchange directories overlap a directory they may not (`INT-RESIDENTS-BLOCK`), on the host's
 * real paths: null, `{ reason: "folder-overlap", field, with, resident? }` (`with` the kind of directory, never its
 * path: `deployment`, `triggers`, `logs`, `jobs`, `sessions`, `residents`, `overlay`, `auth-store`, `sandboxes`,
 * `envelope`, `artifacts`, `settings`, `trigger-folder`, `skills`, `scripts`, `itself` or `resident`, the last naming the other
 * `resident`), or `{ reason: "folder-unreadable", field }` when a path could not be read. `dirs` holds the deployment's
 * directories by those kinds (each a path, or null when it has none): the stores a local job's folder is refused too
 * (the subscription store, the sign-ins to MCP servers beside it, the kept sandboxes, the envelope's folder, the same list `localPlacement` hands the job
 * path), the artifacts store and the settings file's folder; `triggerFolders` every local trigger's folder and
 * `skillsDirs` every trigger's `run.skillsDir`, which other populations' jobs load. A partner's shared directories are
 * its exchange's by design, so the pair's `out` and `in` are not an overlap with each other.
 */
export function residentFolderRefusal(name, residents, { deployment = null, triggers = null, logs = null, jobs = null, sessions = null, residents: residentsDir = null, overlay = null, authStore = null, mcpAuthStore = null, agentAuthStore = null, sandboxes = null, envelope = null, artifacts = null, settings = null, triggerFolders = [], skillsDirs = [], scriptRoots = [] } = {}, { fs = nodeFs } = {}) {
	const entry = residents[name];
	const own = ownDirectories(entry);
	const fixed = [["deployment", deployment], ["triggers", triggers], ["logs", logs], ["jobs", jobs], ["sessions", sessions], ["residents", residentsDir], ["overlay", overlay], ["auth-store", authStore], ["auth-store", mcpAuthStore], ["auth-store", agentAuthStore], ["sandboxes", sandboxes], ["envelope", envelope], ["artifacts", artifacts], ["settings", settings], ...triggerFolders.map((folder) => ["trigger-folder", folder]), ...skillsDirs.map((dir) => ["skills", dir]), ...scriptRoots.map((dir) => ["scripts", dir])].filter(([, path]) => typeof path === "string" && path !== "");
	for (const mine of own) {
		try {
			for (const [kind, path] of fixed) if (directoriesOverlap(mine.path, path, { fs })) return { reason: "folder-overlap", field: mine.field, with: kind };
			for (const other of own) {
				if (other.field !== mine.field && directoriesOverlap(mine.path, other.path, { fs })) return { reason: "folder-overlap", field: mine.field, with: "itself" };
			}
			for (const otherName of Object.keys(residents)) {
				if (otherName === name) continue;
				const partner = entry.exchange?.with === otherName;
				for (const theirs of ownDirectories(residents[otherName])) {
					// The pair's shared directories: my out is my partner's in, and my in its out.
					if (partner && ((mine.field === "exchange.out" && theirs.field === "exchange.in") || (mine.field === "exchange.in" && theirs.field === "exchange.out"))) continue;
					if (directoriesOverlap(mine.path, theirs.path, { fs })) return { reason: "folder-overlap", field: mine.field, with: "resident", resident: otherName };
				}
			}
		} catch {
			return { reason: "folder-unreadable", field: mine.field };
		}
	}
	return null;
}

/** Where the beat file is inside the container: a file directly in the heartbeat mount (`INT-RESIDENT-RUNTIME-CONTRACT`). */
export const RESIDENT_HEARTBEAT_MOUNT = "/run/pi-dispatch/heartbeat";
export const RESIDENT_HEARTBEAT_FILE = "beat";
export const RESIDENT_HEARTBEAT_CONTAINER_PATH = `${RESIDENT_HEARTBEAT_MOUNT}/${RESIDENT_HEARTBEAT_FILE}`;

/**
 * A resident's folders under `PI_RESIDENTS_DIR` on the host (`INT-RESIDENT-RUNTIME-CONTRACT`, "Mounts"): `dir` (0700, the
 * worker's), `heartbeat` (mounted read-write, the only one the resident writes) and its `beat` file, `feed` (its copy of
 * the lifecycle feed, mounted read-only), `credentials` (the writer's drop, mounted read-only) and `secretFiles` (the
 * writer's granted file secrets, mounted read-only at `/run/secrets`) and `pages` (issue #1162: its pages outlet, mounted
 * read-write at `/pages` for an entry with `pages`, made by the worker and kept across restarts), and `inbox` (issue
 * #1166: the answers to its page's questions, mounted read-only at `/inbox` for an entry with `pages.questions`, written
 * only by the worker and kept across restarts) beside its counter file `inboxSeq`, which numbers the answers and is never
 * mounted. Issue #1266: `messages` and `items`, the folders under `inbox` its messages and the items it read land in, and
 * `messagesSeq`, the counter that numbers its messages (issue #1263: an item's file is named by its outbox entry's id,
 * and takes no number), beside `inboxSeq` and never mounted either. Subfolders, never files at
 * the top of `/inbox`: the questions pass removes every file there named as an answer is (`<seq:06d>-<id>.json`, the
 * job inbox's rule a message's file would take too) that answers none of the resident's questions.
 * Built from a name that passes the name rule only, so a path is never built from a key the loader did not
 * admit; anything else throws.
 */
export function residentPaths(residentsDir, name) {
	if (typeof residentsDir !== "string" || residentsDir === "") throw new TypeError("residentPaths: residentsDir is required");
	if (residentNameProblem(name) !== null) throw new TypeError("residentPaths: not a resident name");
	const dir = join(residentsDir, name);
	const heartbeat = join(dir, "heartbeat");
	return Object.freeze({ dir, heartbeat, beat: join(heartbeat, RESIDENT_HEARTBEAT_FILE), feed: join(dir, "feed"), credentials: join(dir, "credentials"), secretFiles: join(dir, "secret-files"), pages: join(dir, "pages"), inbox: join(dir, "inbox"), inboxSeq: join(dir, "inbox.seq"), messages: join(dir, "inbox", "messages"), items: join(dir, "inbox", "items"), messagesSeq: join(dir, "messages.seq") });
}
