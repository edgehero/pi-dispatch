import * as nodeFs from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { ensureUnderAccountRoot } from "./config.mjs";
import { expectRefusal } from "./file-expect.mjs";
import { findDuplicateKey } from "./json-duplicates.mjs";
import { HOST_PERSON_KEYS, hostDescriptionProblem, hostLabelsProblem } from "./host-labels.mjs";
import { modelIdProblem, providerIdProblem } from "./model-ref.mjs";
import { checkDollarInvariant, parseUsdMicros } from "./money.mjs";
import { isNoLimit, isTurnLimit } from "./no-limit.mjs";
import { BUNDLE_FORMATS } from "./secret-profiles.mjs";
import { neededVersion, underDeclared, valueNeededVersion, valueUnderDeclared, versionProblem } from "./store-version.mjs";

/**
 * Runtime-settings overlay: the shared, durable truth between the admin extension and the worker
 * (INT-CONFIG-OVERLAY-CONTRACT, DES-RUNTIME-SETTINGS-FILE-OVERLAY). A flat `settings.json` of optional keys:
 * the fourteen settings in `KNOWN_KEYS` -- `model`, `provider` (non-empty strings), `maxTurns` (int >= 1, or `"none"`
 * for no turn limit, issue #1456), `dailyCap`, `weeklyCap`, `monthlyCap`, `maxTokens`, `dailyTokenCap` (int >= 1), `concurrency` (int 1-10), `softHoldPct`
 * (int 1-99), and the dollar keys `maxCostUsd`, `dailyCostUsd`, `weeklyCostUsd`, `monthlyCostUsd`
 * (a decimal string or number, `parseUsdMicros`) -- the two operator-only resolver tables in
 * `OPERATOR_ONLY_KEYS` (`secretProfiles`, `secretBundles`) and a person's words for the machine (`hostLabels`,
 * `hostDescription`, issue #1321) there too, and an optional `version` that describes the file
 * rather than setting anything (issue #761, `SETTINGS_VERSION`). Read by the worker at each job start and written
 * atomically by the admin extension (tmp + rename). `maxTokens`/`dailyTokenCap` are the optional token
 * controls (issue #25); the dollar keys are issue #501's (a window needs `maxCostUsd`, checked on the merged
 * values by `resolveSettings`).
 *
 * A key this build does not know is dropped from the overlay it hands out and logged, and a writer given the
 * `carry` its read returned writes that key back exactly as it found it, in its place (issue #761): the file is shared
 * by every console, panel and worker of a deployment, and a writer from an older release must not delete a key a newer
 * one added just because it cannot read it.
 *
 * `readOverlay` NEVER throws: a bad settings file returns a discriminated `{ invalid }` rather than an
 * exception, so the processor RETURNS a policy refusal (`settings-overlay-invalid`) instead of letting
 * its catch classify the file as retryable infra and pay to retry a job that can never succeed
 * (CONST-RETRY-INFRA-ONLY). A present-but-unreadable file fails closed -- it never degrades to an empty
 * overlay that would silently restore env's higher `dailyCap` (DES-RUNTIME-SETTINGS-FILE-OVERLAY).
 *
 * Precedence resolved here is overlay > env > default only; `config` already encodes env > default. The
 * `job.data` precedence layer belongs to the processor, not here.
 *
 * Invalid reasons name the offending KEY and its constraint, never the value: settings values may echo
 * operator input, so only key names are safe to surface in logs and refusals (no-pii-in-logs).
 *
 * Custom: overlay validated inline per config.mjs precedent; zod not in deps
 */

export const KNOWN_KEYS = ["model", "provider", "maxTurns", "dailyCap", "weeklyCap", "monthlyCap", "maxTokens", "dailyTokenCap", "concurrency", "softHoldPct", "maxCostUsd", "dailyCostUsd", "weeklyCostUsd", "monthlyCostUsd"];

/**
 * Overlay keys the OVERLAY accepts but no model-callable tool may set. `secretProfiles` maps a profile name
 * to an absolute path to a script the worker executes, which is plainly "a capability the model would
 * GAIN" -- the test `admin/src/index.ts` already applies to `run.image` and `run.resume`.
 *
 * The mechanism is the OMISSION from KNOWN_KEYS above: `dispatch_set` narrows its open string parameter
 * with `KNOWN_KEYS.includes(...)`, and the panel's generic settings dialog is a `ui.select` over the same
 * array, so leaving the key out closes both doors at once. This constant exists so that omission has a NAME
 * and a reason attached to it. Without one, `KNOWN_KEYS` silently stops meaning "keys the overlay accepts"
 * and the next contributor tidies the gap away as an oversight.
 *
 * A profile is declared through the operator-typed `/dispatch` command instead, which pi reaches only from
 * its own user-input path, and every declared path is bounded by PI_SECRET_RESOLVER_ROOTS in the worker.
 *
 * `secretBundles` (issue #704) is the same capability for a bundle resolver, `{ [name]: { path, format } }`, and is
 * operator-only for the same reason: its path is an exec, bounded by the same roots.
 *
 * `hostLabels` and `hostDescription` (issue #1321, `host-labels.mjs`) are operator-only for another: a label decides
 * which machine a job runs on, and a description is a person's free text, which no model reads. Unlike the resolvers
 * they name nothing the host runs, so a person's `overlay-set` may write them from the console (`HOST_SET_KEYS`).
 */
export const OPERATOR_ONLY_KEYS = ["secretProfiles", "secretBundles", ...HOST_PERSON_KEYS];

/** The keys a person may set on one host from the console (`overlay-set`, `INT-HOST-REQUESTS`), and no tool more than `KNOWN_KEYS`. */
export const HOST_SET_KEYS = Object.freeze([...KNOWN_KEYS, ...HOST_PERSON_KEYS]);

/**
 * The highest overlay version this build reads (issue #761, `DES-STORE-VERSION-WHEN-NEEDED`). A file without
 * `version` is version 1, and a writer writes `version` only when the content needs more than 1, so every overlay of
 * today's keys stays byte-identical.
 *
 * `version` is deliberately NOT in `KNOWN_KEYS`: it describes the file, never a setting, so no tool, command or dialog
 * can set it, and it never reaches the overlay a reader hands out. The writer computes it from what it writes.
 */
export const SETTINGS_VERSION = 2;

/**
 * Each overlay key whose ABSENCE an older build would misread (one that narrows: a cap, a refusal, a list a job is
 * held to), with the version that introduced it. A key that is harmless when absent declares nothing and is simply
 * carried by older writers. Empty until a key needs one; raising `SETTINGS_VERSION` and adding the row is one commit.
 */
export const SETTINGS_KEY_VERSIONS = Object.freeze({});

/**
 * Each EXISTING key whose range a later release widens, as `key -> (value) => version`: the version a value needs.
 * A key-name table cannot say this, and an older build meeting the wider value refuses the whole overlay (every job
 * refused `settings-overlay-invalid`) with no stamp to say an upgrade is the fix. So a rule here makes the writer stamp
 * the version for exactly the values that need it. The same holds for a new field inside a closed nested shape
 * (a `secretBundles` entry refuses an unknown field).
 *
 * `maxTurns` (issue #1456), the first row, at 2 when it is `"none"`: an older worker reads the word as a broken number and
 * refuses every job of the host `settings-overlay-invalid`, with a comment and a record each. Stamped, a worker from issue
 * #761 on lets them wait for its upgrade instead, and an older console or panel writes nothing over the file.
 */
export const SETTINGS_VALUE_VERSIONS = Object.freeze({
	maxTurns: (turns) => isNoLimit(turns) ? 2 : 1,
});

/** The lowest version a VALIDATED overlay needs, from its keys and the value rules: 1 while nothing needs more. */
export function settingsVersionFor(overlay, { table = SETTINGS_KEY_VERSIONS, valueTable = SETTINGS_VALUE_VERSIONS } = {}) {
	if (overlay === null || typeof overlay !== "object") return 1;
	return Math.max(neededVersion(Object.keys(overlay), table), valueNeededVersion(overlay, valueTable));
}

// The dollar keys' near-miss spellings (issue #501), already normalised (`overlayKeyShape`), each mapped to the key it
// meant: the four keys, their env names (`PI_MAX_COST_USD` pasted into settings.json is the likeliest slip of all),
// the micro-dollar spelling, `costUsd`, and the bare `maxCost` forms.
const DOLLAR_NEAR_MISSES = Object.freeze({
	maxcostusd: "maxCostUsd", pimaxcostusd: "maxCostUsd", maxcostmicros: "maxCostUsd", costusd: "maxCostUsd", maxcost: "maxCostUsd",
	dailycostusd: "dailyCostUsd", pidailycostusd: "dailyCostUsd", dailycostmicros: "dailyCostUsd", dailycost: "dailyCostUsd",
	weeklycostusd: "weeklyCostUsd", piweeklycostusd: "weeklyCostUsd", weeklycostmicros: "weeklyCostUsd", weeklycost: "weeklyCostUsd",
	monthlycostusd: "monthlyCostUsd", pimonthlycostusd: "monthlyCostUsd", monthlycostmicros: "monthlyCostUsd", monthlycost: "monthlyCostUsd",
});

// A small FIXED look-alike table, to ASCII: Cyrillic а е о р с у х к м т н в і and Greek ο α ε ρ ν τ κ ι (lowercase
// forms; the key is lowercased first, which maps their capitals onto these). Fullwidth forms are mapped by code point.
const LOOK_ALIKES = new Map(Object.entries({
	"\u0430": "a", "\u0435": "e", "\u043E": "o", "\u0440": "p", "\u0441": "c", "\u0443": "y", "\u0445": "x", "\u043A": "k", "\u043C": "m", "\u0442": "t", "\u043D": "h", "\u0432": "b", "\u0456": "i",
	"\u03BF": "o", "\u03B1": "a", "\u03B5": "e", "\u03C1": "p", "\u03BD": "v", "\u03C4": "t", "\u03BA": "k", "\u03B9": "i",
}));

/**
 * An overlay key's shape for the dollar near-miss check (issue #501): fullwidth forms to ASCII, lowercased, the fixed
 * look-alike table applied, and the separators `_`, `-`, `.` and space dropped. Nothing else is removed, so a key with
 * any other character (`host_ü`, `notés`) keeps it and can never EQUAL a target. That is the whole rule: the overlay
 * refuses only an exact match after this, never a subsequence or a distance, because a refusal here stops every job
 * and a false one is worse than a drop. The trigger loader keeps its own, wider sweep (`validateRunModel`): a
 * triggers file is reviewed content refused at load, where a false hit costs an edit, not a day of jobs.
 */
function overlayKeyShape(key) {
	let out = "";
	for (const ch of key.replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).toLowerCase()) {
		out += LOOK_ALIKES.get(ch) ?? ch;
	}
	return out.replace(/[_\-. ]/g, "");
}

function isIntAtLeast(value, min) {
	return Number.isInteger(value) && value >= min;
}

function isIntInRange(value, min, max) {
	return Number.isInteger(value) && value >= min && value <= max;
}

/**
 * The absolute path of the settings overlay: `PI_SETTINGS_FILE` wins, an unset or empty value falls back
 * to the durable default.
 *
 * RE-EXPORTED, not re-derived. It used to be a second copy of `config.mjs`'s expression, and two copies
 * of a defaulting rule are how a panel and a worker come to read different files. This module keeps the
 * name because `@edgehero/pi-dispatch/runtime-settings` is the import path the admin and the export-map
 * probe already use; config.mjs owns the rule because it owns the default the rule falls back to.
 */
export { settingsFilePath } from "./config.mjs";

/**
 * Validate a parsed overlay FILE against the key contract: `{ overlay, unknownKeys }` (the sanitized overlay of known
 * keys only, and the names this build does not know, in file order), `{ invalid }`, or `{ invalid, newer: true }` for
 * a file written by a newer pi-dispatch. Shared by `readOverlayDocument` (post-parse) and `writeOverlay`'s re-read of
 * its own output, so a single definition governs both directions. Unknown keys are dropped from `overlay` and logged,
 * leaving it valid; any invalid known key fails the WHOLE object.
 *
 * The VERSION IS JUDGED FIRST, before any key (issue #761). A newer file may hold a value this build's rules refuse (a
 * range a later release widened), and judged key by key it would read as broken when the truth is "upgrade". A broken
 * `version` (not an integer of 1 or more) is an ordinary `{ invalid }`. Then, after the keys, a known key or value
 * that needs a higher version than the file declares is refused by name: such a file was written by hand or by a
 * writer that dropped the stamp, and an older build would read it without the key.
 */
export function validateOverlay(parsed, log = () => {}, { supported = SETTINGS_VERSION, table = SETTINGS_KEY_VERSIONS, valueTable = SETTINGS_VALUE_VERSIONS, reading = false } = {}) {
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		return { invalid: "root must be a JSON object" };
	}
	const declared = Object.hasOwn(parsed, "version") ? parsed.version : undefined;
	const problem = versionProblem(declared, { supported, what: "settings file" });
	if (problem) return problem.newer ? { invalid: problem.message, newer: true } : { invalid: problem.message };
	const result = validateKeys(parsed, log, { reading });
	if (result.invalid) return result;
	const short = underDeclared(Object.keys(result.overlay), table, declared);
	if (short) return { invalid: `${short.field} needs settings version ${short.needs}, and the file declares ${declared ?? 1}` };
	const shortValue = valueUnderDeclared(result.overlay, valueTable, declared);
	if (shortValue) return { invalid: `${shortValue.field} holds a value that needs settings version ${shortValue.needs}, and the file declares ${declared ?? 1}` };
	return result;
}

/**
 * The per-key half of `validateOverlay`, and all of what `writeOverlay` asks of a CANDIDATE: `{ overlay, unknownKeys }`
 * or `{ invalid }`. `version` is skipped here, never copied: the file's is judged by `validateOverlay`, and a
 * candidate's is ignored because the writer computes the version from what it writes.
 */
function validateKeys(candidate, log, { reading = false } = {}) {
	if (candidate === null || typeof candidate !== "object" || Array.isArray(candidate)) {
		return { invalid: "root must be a JSON object" };
	}
	const overlay = {};
	const unknownKeys = [];
	for (const key of Object.keys(candidate)) {
		const value = candidate[key];
		switch (key) {
			case "version":
				break;
			case "model":
			case "provider": {
				// Issue #673: the one model-id and provider-id shape a trigger's run.model and run.provider, PI_MODEL and
				// PI_PROVIDER are held to (model-ref.mjs), so a run on the overlay's model is one the console's runs
				// filter can find. Here, not at one admin surface, because every write (dispatch_set, /dispatch set,
				// the panel dialog, the console's setting-set) and every read goes through this function: a bad value
				// is refused at write, and one already on disk makes the overlay invalid, the loud path jobs and doctor
				// already take. The value is never echoed. Kept in its original case: only the check lowercases.
				const problem = key === "model" ? modelIdProblem(value) : providerIdProblem(value);
				if (problem !== null) return { invalid: `${key} ${problem}` };
				overlay[key] = value;
				break;
			}
			case "maxTurns":
				// Issue #1456: the one cap a person may lift by its word. Every other spelling, 0 included, fails the file.
				if (!isTurnLimit(value)) return { invalid: 'maxTurns must be an integer >= 1, or "none" for no turn limit' };
				overlay[key] = value;
				break;
			case "dailyCap":
			case "weeklyCap":
			case "monthlyCap":
			case "maxTokens":
			case "dailyTokenCap":
				// Overlay caps are positive ints. A window/cap is DISABLED by absence, not by a 0 -- `unset weeklyCap`
				// drops the key so it falls through to env, which unset means the window is off (config.mjs). The
				// token knobs (maxTokens, dailyTokenCap) follow the same "absent = disabled" shape (issue #25).
				if (!isIntAtLeast(value, 1)) return { invalid: `${key} must be an integer >= 1` };
				overlay[key] = value;
				break;
			case "concurrency":
				// Range-checked here, not via config's positiveInt: that helper has no upper bound and parses
				// env strings, so it cannot enforce the 1-10 ceiling this key carries over a JSON number.
				if (!isIntInRange(value, 1, 10)) return { invalid: "concurrency must be an integer 1-10" };
				overlay[key] = value;
				break;
			case "secretProfiles": {
				// REQ-TRIGGER-SECRETS. `{ [name]: "/abs/path" }`, the panel-authored half of the resolver
				// table. The shape is checked here and the PATH BOUND is not: whether a path is allowed is
				// PI_SECRET_RESOLVER_ROOTS' question, and it is asked in the worker at resolution time rather
				// than here, because this same validator runs inside the admin extension where a "yes" would
				// prove nothing about the host the job will run on.
				//
				// An invalid value fails the WHOLE overlay, which is this function's documented rule and is
				// deliberate here too: a half-read profile table is a deployment that believes it has a
				// resolver it does not.
				if (value === null || typeof value !== "object" || Array.isArray(value)) {
					return { invalid: "secretProfiles must be an object mapping profile names to resolver paths" };
				}
				for (const name of Object.keys(value)) {
					if (!/^[A-Za-z0-9._-]+$/.test(name)) {
						return { invalid: "secretProfiles names may use letters, digits, dot, dash and underscore only" };
					}
					if (typeof value[name] !== "string" || value[name].trim() === "") {
						return { invalid: `secretProfiles.${name} must be a non-empty absolute path` };
					}
				}
				overlay[key] = { ...value };
				break;
			}
			case "secretBundles": {
				// Issue #704. `{ [name]: { path: "/abs/path", format: "dotenv" | "json" } }`, the panel-authored half of
				// PI_SECRET_BUNDLES. `secretProfiles`' rules (shape here, the path bound in the worker, an invalid value
				// fails the whole overlay), plus two of its own: the format is REQUIRED and never guessed (secret-profiles.mjs
				// `parseSecretBundleProfiles` says why), and an unknown field refuses rather than drops, because a misspelt
				// `fromat` would otherwise read as declared while the entry has no format at all.
				if (value === null || typeof value !== "object" || Array.isArray(value)) {
					return { invalid: "secretBundles must be an object mapping bundle profile names to { path, format }" };
				}
				const bundles = {};
				for (const name of Object.keys(value)) {
					if (!/^[A-Za-z0-9._-]+$/.test(name)) {
						return { invalid: "secretBundles names may use letters, digits, dot, dash and underscore only" };
					}
					const entry = value[name];
					if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
						return { invalid: `secretBundles.${name} must be an object { path, format }` };
					}
					const extra = Object.keys(entry).find((k) => k !== "path" && k !== "format");
					if (extra !== undefined) return { invalid: `secretBundles.${name} has an unknown field (only path and format are read)` };
					if (typeof entry.path !== "string" || entry.path.trim() === "") {
						return { invalid: `secretBundles.${name}.path must be a non-empty absolute path` };
					}
					if (!BUNDLE_FORMATS.includes(entry.format)) {
						return { invalid: `secretBundles.${name}.format must be ${BUNDLE_FORMATS.join(" or ")}` };
					}
					Object.defineProperty(bundles, name, { value: { path: entry.path, format: entry.format }, enumerable: true, writable: true, configurable: true });
				}
				overlay[key] = bundles;
				break;
			}
			case "hostLabels": {
				const problem = hostLabelsProblem(value);
				if (problem !== null) return { invalid: problem };
				overlay[key] = [...value];
				break;
			}
			case "hostDescription": {
				// Nothing of a job goes by it, so a bad one written by hand is no reason to refuse every job: a read leaves it out, says so
				// and carries it as a key it does not know. A write of one is still refused.
				const problem = hostDescriptionProblem(value);
				if (problem !== null && !reading) return { invalid: problem };
				if (problem !== null) {
					log("settings_host_description_ignored", { rule: problem });
					unknownKeys.push(key);
				} else overlay[key] = value;
				break;
			}
			case "maxCostUsd":
			case "dailyCostUsd":
			case "weeklyCostUsd":
			case "monthlyCostUsd":
				// Issue #501: the per-job dollar cap and the three dollar windows. Kept AS WRITTEN (a string or a number)
				// once it parses, so the file the admin writes back holds what the operator typed, never a converted
				// number; the worker converts it to micro-dollars per job, exactly as it converts env's. A window needs
				// `maxCostUsd`, a cross-key rule this per-key check cannot see: `resolveSettings` applies it to the
				// merged values.
				try {
					parseUsdMicros(value, key);
				} catch (error) {
					return { invalid: error.message };
				}
				overlay[key] = value;
				break;
			case "softHoldPct":
				// A percentage of each active cap; 100 would equal the hard wall (no band) and 0 has no meaning,
				// so the enforced band is 1-99. Absence disables the soft-hold entirely.
				if (!isIntInRange(value, 1, 99)) return { invalid: "softHoldPct must be an integer 1-99" };
				overlay[key] = value;
				break;
			default: {
				// Issue #501: a near miss of a DOLLAR key is refused when its shape (`overlayKeyShape`: case, the
				// separators, a fixed look-alike table) EXACTLY equals a known misspelling: `maxcostusd`, `MaxCostUsd`,
				// `max_cost_usd`, `max<U+0421>ostUsd`, `PI_MAX_COST_USD`, `maxCostMicros`, `costUsd`. Dropped and logged,
				// the operator's cap would not apply while the file reads as setting one. Every other unknown key keeps
				// the forward-compatible drop-and-log, `host_<U+00FC>` and `maxCostCents` included.
				const meant = Object.hasOwn(DOLLAR_NEAR_MISSES, overlayKeyShape(key)) ? DOLLAR_NEAR_MISSES[overlayKeyShape(key)] : undefined;
				if (meant !== undefined) return { invalid: `${key} is not a settings key -- did you mean ${meant}? A dollar cap the worker drops would not apply while the file reads as set` };
				log("settings_overlay_unknown_key", { key });
				// Issue #761: the ONE place that decides a key is unknown, so the list a writer carries cannot drift from
				// this switch. A near miss never gets here (refused above), so it is never carried either.
				unknownKeys.push(key);
			}
		}
	}
	return { overlay, unknownKeys };
}

/**
 * Read the overlay at `path` for a writer (issue #761): `{ overlay, carry: { doc, unknownKeys }, text }` on success,
 * `{ invalid }` with a key-only reason, or `{ invalid, newer: true }` for a file written by a newer pi-dispatch.
 * NEVER throws. `carry` is what `writeOverlay` needs to write back every key this build does not know (the parsed
 * document and the unknown names), and `text` is the file as read, for a writer's `expect` snapshot.
 *
 * A missing file (ENOENT) is the normal empty overlay, `{ overlay: {}, carry: null, text: null }` (`null` is
 * `fileSnapshot`'s encoding of a missing file). Any OTHER read error (EACCES, EISDIR, ...) is `{ invalid }`: a
 * present-but-unreadable file must fail closed, not silently become an empty overlay that restores env's higher
 * `dailyCap`. Unparseable JSON, a duplicate key, a non-object root, a broken `version` or an invalid known key is
 * `{ invalid }`.
 *
 * `supported`, `table` and `valueTable` default to this build's and are injectable so a test can run the version
 * machinery while the shipped tables are empty.
 */
export function readOverlayDocument(path, { fs = nodeFs, log = () => {}, supported = SETTINGS_VERSION, table = SETTINGS_KEY_VERSIONS, valueTable = SETTINGS_VALUE_VERSIONS } = {}) {
	let text;
	try {
		text = fs.readFileSync(path, "utf8");
	} catch (err) {
		if (err?.code === "ENOENT") return { overlay: {}, carry: null, text: null }; // missing file is a normal empty overlay
		return { invalid: `settings file unreadable (${err?.code ?? "read-error"})` };
	}
	const read = judgeOverlayText(text, log, { supported, table, valueTable });
	if (read.invalid) return read;
	return { overlay: read.overlay, carry: { doc: read.doc, unknownKeys: read.unknownKeys }, text };
}

/**
 * The settings file's TEXT judged as a reader judges it: `{ overlay, unknownKeys, doc }`, `{ invalid }` or
 * `{ invalid, newer: true }`. Shared by the read and by `writeOverlay`'s re-read of its own output, so the writer can
 * never produce a file the reader refuses.
 */
function judgeOverlayText(text, log, versions) {
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch {
		return { invalid: "settings file is not valid JSON" };
	}
	// Issue #501: a duplicate key is refused, the triggers file's rule. JSON.parse keeps the LAST value, so
	// `{"maxCostUsd":"1","maxCostUsd":"999"}` would run under $999 while the first line reads as $1. Only the KEY
	// is named, never a value. `writeOverlay` serialises an object, so a file it wrote never has one.
	const duplicate = findDuplicateKey(text);
	if (duplicate) return { invalid: `settings file has a duplicate key ${JSON.stringify(duplicate.key)}: JSON keeps the last value, so the file that reads and the file that runs differ` };
	const result = validateOverlay(parsed, log, { ...versions, reading: true });
	if (result.invalid) return result;
	return { ...result, doc: parsed };
}

/**
 * Read the overlay at `path`. Returns `{ overlay }` (known keys only) on success, or `{ invalid }` with
 * a key-only reason on failure, plus `newer: true` when the file was written by a newer pi-dispatch (issue #761: the
 * worker defers rather than refuses then). NEVER throws. `readOverlayDocument`'s rules, without the carry.
 *
 * A key this build does not know NEVER appears in `overlay`, and that is load-bearing beyond tidiness: the admin's
 * `withoutOperatorOnly` keeps operator-only values out of model-visible views with a BLOCK list, so a future
 * operator-only key, unknown to this build, is kept out only because it never enters the overlay.
 */
export function readOverlay(path, { fs = nodeFs, log = () => {} } = {}) {
	const read = readOverlayDocument(path, { fs, log });
	if (read.invalid) return read.newer === true ? { invalid: read.invalid, newer: true } : { invalid: read.invalid };
	return { overlay: read.overlay };
}

/**
 * Resolve the fourteen effective settings from `config` and a validated `overlay`: overlay value where the
 * overlay sets it, else the config value. Precedence is overlay > env > default only -- `config`
 * already carries env > default. `weeklyCap`/`monthlyCap`/`maxTokens`/`dailyTokenCap`/`softHoldPct` and the
 * four dollar keys may resolve to `null` (their config value when unset), meaning that window / cap / band is
 * disabled. `job.data` is NOT merged here; that layer is the processor's.
 */
export function effectiveSettings(config, overlay) {
	const o = overlay ?? {};
	return {
		provider: o.provider ?? config.provider,
		model: o.model ?? config.model,
		maxTurns: o.maxTurns ?? config.maxTurns,
		dailyCap: o.dailyCap ?? config.dailyCap,
		weeklyCap: o.weeklyCap ?? config.weeklyCap,
		monthlyCap: o.monthlyCap ?? config.monthlyCap,
		maxTokens: o.maxTokens ?? config.maxTokens,
		dailyTokenCap: o.dailyTokenCap ?? config.dailyTokenCap,
		concurrency: o.concurrency ?? config.concurrency,
		softHoldPct: o.softHoldPct ?? config.softHoldPct,
		maxCostUsd: o.maxCostUsd ?? config.maxCostUsd,
		dailyCostUsd: o.dailyCostUsd ?? config.dailyCostUsd,
		weeklyCostUsd: o.weeklyCostUsd ?? config.weeklyCostUsd,
		monthlyCostUsd: o.monthlyCostUsd ?? config.monthlyCostUsd,
	};
}

/**
 * The per-job settings the worker runs with, from `config` and a `readOverlay` result: `{ invalid }` when the
 * overlay is invalid or the MERGED values break a cross-key rule, else the effective settings plus
 * `secretProfiles`. Pure, so the processor's one settings read (start.mjs `getSettings`) is testable without
 * booting a worker.
 *
 * The dollar invariant (issue #501) runs HERE, on merged values, because `validateOverlay` sees one key at a
 * time and the overlay alone: a window in the overlay with the per-job cap in env is valid, and a check of
 * the overlay alone would refuse it. An invalid result becomes the `settings-overlay-invalid` refusal, before
 * any spend.
 *
 * `secretProfiles` (REQ-TRIGGER-SECRETS) rides ALONGSIDE the effective keys rather than inside them:
 * `effectiveSettings` resolves `overlay > env` over a fixed literal whose tests pin its key set, and this key
 * deliberately has no such precedence (a name declared in both sources is refused per delivery, not silently
 * won by either). `secretBundles` (issue #704) rides beside it for the same reason, under the same rule.
 *
 * A file written by a newer pi-dispatch keeps its `newer: true` (issue #761), so the processor can defer the job for an
 * upgrade instead of refusing it; every other invalid read is exactly `{ invalid }`, as it always was.
 */
export function resolveSettings(config, read) {
	if (read.invalid) return read.newer === true ? { invalid: read.invalid, newer: true } : { invalid: read.invalid };
	const settings = effectiveSettings(config, read.overlay);
	const broken = checkDollarInvariant(settings);
	if (broken) return broken;
	return { ...settings, secretProfiles: read.overlay?.secretProfiles ?? {}, secretBundles: read.overlay?.secretBundles ?? {} };
}

/**
 * The file text for a validated overlay (issue #761): 2-space JSON and a trailing newline.
 *
 * Without `carry` it is exactly `JSON.stringify(validated, null, 2)` plus the newline, the bytes this writer always
 * wrote. With it, the text follows the FILE's key order: walking `carry.doc`, a key this build does not know is written
 * with its value as read, a known key is written from `validated` only if it is still there (so an unset removes it),
 * and `version` is skipped; then the keys `validated` sets that the file did not have are appended in the candidate's
 * order. So a changed key keeps its line, a file of known keys is rewritten byte for byte, and a key from a later
 * release survives a write by an older console. `version` leads, and only when the content needs more than 1: the
 * writer owns it, so a hand-written `"version": 1` is dropped and a stamp whose key was unset goes with it.
 *
 * Built with `Object.defineProperty`, `secretBundles`' precedent above: an assignment to a carried key named
 * `__proto__` would set the result's PROTOTYPE and drop the key from the text, while a defined property stays data.
 * Known residual: JavaScript lists integer-like keys (`"1"`) first in any object, so such a carried key moves to the top.
 */
function overlayText(validated, carry, versions) {
	const out = {};
	const put = (key, value) => Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
	const version = settingsVersionFor(validated, versions);
	if (version > 1) put("version", version);
	const doc = carry?.doc;
	if (doc !== null && typeof doc === "object" && !Array.isArray(doc)) {
		const unknown = new Set(Array.isArray(carry.unknownKeys) ? carry.unknownKeys : []);
		for (const key of Object.keys(doc)) {
			if (key === "version") continue;
			if (Object.hasOwn(validated, key)) put(key, validated[key]);
			else if (unknown.has(key)) put(key, doc[key]);
		}
	}
	for (const key of Object.keys(validated)) {
		if (!Object.hasOwn(out, key)) put(key, validated[key]);
	}
	return `${JSON.stringify(out, null, 2)}\n`;
}

/**
 * Write `candidate` to `path` atomically. Validates with the same rules as `readOverlay` (an invalid
 * candidate returns `{ invalid }` and touches no file; an empty `{}` candidate is valid), serialises
 * the validated overlay with 2-space indent and a trailing newline, writes a same-directory tmp file of
 * its own, then renames it over `path`. NEVER throws.
 *
 * The tmp name is `<path>.<pid>.<random>.tmp`, created exclusively (`wx`), as `writePauseWindows` and the admin's
 * `replaceFile` do (issue #642). It was a fixed `<path>.tmp`, harmless while one process wrote the overlay; the
 * console and the pi extension are two, and a shared name lets one rename the other's bytes past its own re-check.
 * A write that fails after the tmp exists removes it, so a unique name never becomes litter. A file already at the tmp
 * name (another writer's, or one planted there) refuses the write rather than being overwritten, and is left alone:
 * the exclusive create is what makes the name this writer's. `random` is injectable so a test can aim at that name.
 *
 * `expect` (issue #642): the `{ path, text }` snapshots the change was built from (the admin's `writeInputs`, taken
 * before an operator's confirm). Right before the rename each file is re-read, and a difference refuses with nothing
 * written (`file-expect.mjs`). Without it the write is what it always was.
 *
 * The rename is retried once on EPERM to ride out a Windows AV/indexer briefly locking the destination;
 * a second failure surfaces as `{ invalid }`, never a throw. Returns `{ ok: true }` on success.
 *
 * `carry` (issue #761): `readOverlayDocument`'s `carry` for the file the candidate was built from. With it, the text
 * keeps the FILE's key order and every key this build does not know, exactly as read (`overlayText`); without it, the
 * output is what it always was. Only what came from the file is carried: an unknown key on the candidate itself
 * (anything a `mutate` added) is still dropped and logged, so no caller can write an arbitrary key through here. The
 * output is then judged by the reader's own rules before the tmp file exists, so a write never leaves a file the
 * worker would refuse. `table`, `valueTable` and `supported` are the version rules, injectable for tests.
 */
export function writeOverlay(path, candidate, { fs = nodeFs, log = () => {}, expect = null, carry = null, random = randomBytes, supported = SETTINGS_VERSION, table = SETTINGS_KEY_VERSIONS, valueTable = SETTINGS_VALUE_VERSIONS } = {}) {
	const result = validateKeys(candidate, log);
	if (result.invalid) return { invalid: result.invalid };
	// A carry is only ever a READABLE file's (`readOverlayDocument` refuses the rest), and this keeps it so for any
	// caller: the text below drops the file's `version` and writes its own, so a newer file's carry would otherwise come
	// out stamped as a version this build vouches for, under keys it cannot read.
	const carried = carry?.doc;
	if (carried !== null && typeof carried === "object" && Object.hasOwn(carried, "version")) {
		const problem = versionProblem(carried.version, { supported, what: "settings file" });
		if (problem) return problem.newer ? { invalid: problem.message, newer: true } : { invalid: problem.message };
	}
	const data = overlayText(result.overlay, carry, { table, valueTable });
	// The reader's own judgement of the bytes about to be written (parse, duplicate keys, version, every key), silently:
	// the candidate's unknown keys were logged above, and the carried ones were logged when the file was read.
	const reread = judgeOverlayText(data, () => {}, { supported, table, valueTable });
	if (reread.invalid) return { invalid: reread.invalid };

	try {
		// Issue #464: on an account with no home the overlay's default lives in the per-account temp root, which is made
		// this account's (0700) or refused, as the worker's boot does, before a file that outranks .env is written there.
		ensureUnderAccountRoot(dirname(path), { fs: { mkdirSync: fs.mkdirSync, lstatSync: fs.lstatSync ?? nodeFs.lstatSync, statSync: fs.statSync ?? nodeFs.statSync, chmodSync: fs.chmodSync ?? nodeFs.chmodSync } });
		fs.mkdirSync(dirname(path), { recursive: true });
	} catch (err) {
		return { invalid: err?.piDispatchConfig ? `settings dir refused: ${err.message}` : `settings dir unwritable (${err?.code ?? "mkdir-error"})` };
	}

	const tmp = `${path}.${process.pid}.${random(6).toString("hex")}.tmp`;
	const drop = () => {
		try {
			fs.unlinkSync?.(tmp);
		} catch {
			// nothing to drop
		}
	};
	try {
		fs.writeFileSync(tmp, data, { flag: "wx" });
	} catch (err) {
		return { invalid: `settings write failed (${err?.code ?? "write-error"})` };
	}

	const changed = expectRefusal(fs, expect);
	if (changed) {
		drop();
		return { invalid: changed };
	}

	try {
		fs.renameSync(tmp, path);
	} catch (err) {
		if (err?.code !== "EPERM") {
			drop();
			return { invalid: `settings rename failed (${err?.code ?? "rename-error"})` };
		}
		try {
			fs.renameSync(tmp, path); // single retry: Windows AV/indexer lock is transient
		} catch (retryErr) {
			drop();
			return { invalid: `settings rename failed (${retryErr?.code ?? "rename-error"})` };
		}
	}
	return { ok: true };
}
